import express, { Request, Response } from 'express';
import { OpenAI } from 'openai';
import { RateLimiterMemory } from 'rate-limiter-flexible';
import jwt from 'jsonwebtoken';
import {
  corsHeadersFor,
  generateSessionId,
  generateSigningKey,
  resolveJwtSecret,
  verifyRequestSignature,
} from './security';

export interface PerishableServerOptions {
  /**
   * The OpenAI API key
   */
  openaiApiKey: string;
  
  /**
   * The base URL for the OpenAI API (default: https://api.openai.com/v1)
   */
  openaiBaseUrl?: string;
  
  /**
   * The port to run the server on
   */
  port?: number;
  
  /**
   * Rate limiting options
   */
  rateLimitOptions?: {
    points?: number; // Number of points
    duration?: number; // Per duration in seconds
    blockDuration?: number; // Block duration in seconds
  };
  
  /**
   * Client validation options
   */
  clientValidationOptions?: {
    enableFingerprintValidation?: boolean;
    maxSessionsPerFingerprint?: number;
    enableEntropyValidation?: boolean;
    minEntropyThreshold?: number;
  };
  
  /**
   * Session options
   */
  sessionOptions?: {
    timeout?: number; // Session timeout in milliseconds
    /**
     * Secret for JWT signing. Falls back to the PERISHABLE_JWT_SECRET
     * environment variable; if neither is set, a random secret is generated
     * for this process and a warning is printed.
     */
    jwtSecret?: string;
  };
  
  /**
   * Security options
   */
  securityOptions?: {
    enableCORS?: boolean;
    /**
     * Origins allowed to call the proxy from a browser. Listed origins are
     * echoed back with credentials allowed; '*' allows any origin without
     * credentials. Default: [] (no cross-origin access).
     */
    allowedOrigins?: string[];
    /**
     * Reject /openai requests that do not carry a valid X-Request-Signature.
     * Default: false (unsigned requests are accepted; signed ones are verified).
     */
    requireRequestSignature?: boolean;
    enableHelmet?: boolean;
    enableCompression?: boolean;
  };
}

interface SessionData {
  sessionId: string;
  fingerprint: string;
  createdAt: number;
  lastAccessed: number;
  entropyData?: string; // Store entropy data for validation
  signingKey: string; // Per-session HMAC key for request signatures
}

export class PerishableServer {
  private app: express.Application;
  private openai: OpenAI;
  private port: number;
  private sessions: Map<string, SessionData>;
  private sessionTimeout: number;
  private rateLimiter: RateLimiterMemory;
  private enableFingerprintValidation: boolean;
  private maxSessionsPerFingerprint: number;
  private enableEntropyValidation: boolean;
  private minEntropyThreshold: number;
  private allowedOrigins: string[];
  private jwtSecret: string;
  private jwtSecretSource: 'options' | 'environment' | 'generated';
  private requireRequestSignature: boolean;

  constructor(options: PerishableServerOptions) {
    this.app = express();
    this.port = options.port || 3000;
    this.openai = new OpenAI({ 
      apiKey: options.openaiApiKey,
      baseURL: options.openaiBaseUrl || 'https://api.openai.com/v1'
    });
    this.sessions = new Map();
    
    // Set up session options
    const { timeout = 30 * 60 * 1000, jwtSecret } = options.sessionOptions || {}; // 30 minutes default
    this.sessionTimeout = timeout;
    const resolvedSecret = resolveJwtSecret(jwtSecret);
    this.jwtSecret = resolvedSecret.secret;
    this.jwtSecretSource = resolvedSecret.source;
    
    // Set up rate limiting
    const { 
      points = 100, 
      duration = 60,
      blockDuration = 60
    } = options.rateLimitOptions || {};
    
    this.rateLimiter = new RateLimiterMemory({
      points,
      duration,
      blockDuration
    });
    
    // Set up client validation options
    const { 
      enableFingerprintValidation = true, 
      maxSessionsPerFingerprint = 5,
      enableEntropyValidation = true,
      minEntropyThreshold = 50
    } = options.clientValidationOptions || {};
    
    this.enableFingerprintValidation = enableFingerprintValidation;
    this.maxSessionsPerFingerprint = maxSessionsPerFingerprint;
    this.enableEntropyValidation = enableEntropyValidation;
    this.minEntropyThreshold = minEntropyThreshold;
    
    // Set up security options
    const { 
      enableCORS = true,
      allowedOrigins = [],
      requireRequestSignature = false
    } = options.securityOptions || {};
    
    this.allowedOrigins = enableCORS ? allowedOrigins : [];
    this.requireRequestSignature = requireRequestSignature;
    
    this.setupMiddleware();
    this.setupRoutes();
    this.setupSessionCleanup();
  }

  private setupMiddleware(): void {
    // Parse JSON bodies
    // Keep the raw body so request signatures can be verified byte-for-byte
    this.app.use(express.json({
      limit: '10mb',
      verify: (req, _res, buf) => {
        (req as any).rawBody = buf.toString('utf8');
      }
    }));
    
    // Add CORS headers for allowed origins only
    if (this.allowedOrigins.length > 0) {
      this.app.use((req, res, next) => {
        const headers = corsHeadersFor(req.get('Origin'), this.allowedOrigins);
        for (const [name, value] of Object.entries(headers)) {
          res.header(name, value);
        }
        next();
      });
    }
    
    // Add security headers
    this.app.use((req, res, next) => {
      res.header('X-Content-Type-Options', 'nosniff');
      res.header('X-Frame-Options', 'DENY');
      res.header('X-XSS-Protection', '1; mode=block');
      next();
    });
    
    // Rate limiting middleware
    this.app.use(async (req: Request, res: Response, next) => {
      try {
        // Use IP address and session ID for rate limiting
        const sessionId = req.header('X-Session-ID') || '';
        const clientId = `${req.ip}:${sessionId}`;
        
        await this.rateLimiter.consume(clientId);
        next();
      } catch (error) {
        res.status(429).json({ 
          error: 'Rate limit exceeded',
          message: 'Too many requests, please try again later'
        });
      }
    });
    
    // Session validation middleware using JWT
    this.app.use('/openai/*', async (req: Request, res: Response, next) => {
      const authHeader = req.header('Authorization');
      const signatureHeader = req.header('X-Request-Signature');
      
      if (!authHeader) {
        return res.status(401).json({ 
          error: 'Missing authorization header',
          message: 'Authorization header with JWT token is required'
        });
      }
      
      // Extract token from "Bearer <token>" format
      const token = authHeader.startsWith('Bearer ') ? authHeader.substring(7) : authHeader;
      
      try {
        // Verify JWT token
        const decoded = jwt.verify(token, this.jwtSecret, { algorithms: ['HS256'] }) as any;
        
        // Check if token is expired
        if (Date.now() > decoded.exp * 1000) {
          return res.status(401).json({ 
            error: 'Token expired',
            message: 'Session token has expired'
          });
        }
        
        // Validate fingerprint if enabled
        if (this.enableFingerprintValidation) {
          const { fingerprint } = req.body || {};
          if (fingerprint && decoded.fingerprint !== fingerprint) {
            return res.status(401).json({ 
              error: 'Fingerprint mismatch',
              message: 'Client fingerprint does not match session'
            });
          }
        }
        
        // Validate entropy if enabled
        if (this.enableEntropyValidation) {
          const { fingerprint } = req.body || {};
          if (fingerprint && !this.hasSufficientEntropy(fingerprint)) {
            return res.status(401).json({ 
              error: 'Insufficient entropy',
              message: 'Client has not provided sufficient interaction entropy'
            });
          }
        }
        
        // Validate request signature if provided (or if required)
        if (signatureHeader || this.requireRequestSignature) {
          const valid = signatureHeader
            ? await this.validateRequestSignature(req, signatureHeader, decoded.sessionId)
            : false;
          if (!valid) {
            return res.status(401).json({ 
              error: 'Invalid signature',
              message: 'Request signature is missing or invalid'
            });
          }
        }
        
        // Add session data to request for use in routes
        (req as any).session = decoded;
        next();
      } catch (error) {
        return res.status(401).json({ 
          error: 'Invalid token',
          message: 'Session token is invalid or malformed'
        });
      }
    });
  }

  private setupRoutes(): void {
    // Health check endpoint
    this.app.get('/health', (req: Request, res: Response) => {
      res.status(200).json({ 
        status: 'ok',
        timestamp: new Date().toISOString(),
        uptime: process.uptime()
      });
    });
    
    // Session creation endpoint with JWT
    this.app.post('/session', async (req: Request, res: Response) => {
      try {
        const { fingerprint, entropyData } = req.body;
        
        if (!fingerprint) {
          return res.status(400).json({ 
            error: 'Missing fingerprint',
            message: 'Fingerprint is required to create a session'
          });
        }
        
        // Check if fingerprint validation is enabled
        if (this.enableFingerprintValidation) {
          // Count existing sessions for this fingerprint
          let sessionCount = 0;
          for (const session of this.sessions.values()) {
            if (session.fingerprint === fingerprint) {
              sessionCount++;
            }
          }
          
          // Check if we've exceeded the maximum sessions per fingerprint
          if (sessionCount >= this.maxSessionsPerFingerprint) {
            return res.status(429).json({ 
              error: 'Maximum sessions exceeded',
              message: `Maximum sessions per fingerprint exceeded (${this.maxSessionsPerFingerprint})`
            });
          }
        }
        
        // Validate entropy if enabled
        if (this.enableEntropyValidation) {
          if (!this.hasSufficientEntropy(fingerprint)) {
            return res.status(400).json({ 
              error: 'Insufficient entropy',
              message: 'Client has not provided sufficient interaction entropy'
            });
          }
        }
        
        // Generate a new session ID
        const sessionId = this.generateSessionId();
        
        const signingKey = generateSigningKey();
        
        // Create JWT token
        const token = jwt.sign(
          {
            sessionId,
            fingerprint,
            createdAt: Date.now(),
            exp: Math.floor(Date.now() / 1000) + (this.sessionTimeout / 1000)
          },
          this.jwtSecret,
          { algorithm: 'HS256' }
        );
        
        // Store session data
        const sessionData: SessionData = {
          sessionId,
          fingerprint,
          createdAt: Date.now(),
          lastAccessed: Date.now(),
          entropyData,
          signingKey
        };
        
        this.sessions.set(sessionId, sessionData);
        
        // Return session data with JWT token
        res.status(200).json({
          token,
          sessionId,
          expiresAt: Date.now() + this.sessionTimeout,
          signingKey,
        });
      } catch (error) {
        console.error('Error creating session:', error);
        res.status(500).json({ 
          error: 'Internal server error',
          message: 'An error occurred while creating the session'
        });
      }
    });
    
    // Proxy endpoint for OpenAI API calls
    this.app.use('/openai/*', async (req: Request, res: Response) => {
      try {
        // Extract the OpenAI API endpoint from the request
        const openaiEndpoint = req.url.replace('/openai', '');
        const session = (req as any).session;
        
        // Use the configured base URL or default to OpenAI
        const baseUrl = this.openai.baseURL || 'https://api.openai.com/v1';
        
        // Prepare the request to OpenAI
        const openaiResponse = await fetch(`${baseUrl}${openaiEndpoint}`, {
          method: req.method,
          headers: {
            'Authorization': `Bearer ${this.openai.apiKey}`,
            'Content-Type': 'application/json',
          },
          body: JSON.stringify(req.body),
        });
        
        // Get response data
        const data = await openaiResponse.json();
        
        // Update last accessed time
        if (session && session.sessionId) {
          const sessionData = this.sessions.get(session.sessionId);
          if (sessionData) {
            sessionData.lastAccessed = Date.now();
          }
        }
        
        // Send response back to client
        res.status(openaiResponse.status).json(data);
      } catch (error) {
        console.error('Error proxying request to OpenAI:', error);
        res.status(500).json({ 
          error: 'Error communicating with OpenAI API',
          message: 'An error occurred while communicating with the OpenAI API'
        });
      }
    });
  }

  private generateSessionId(): string {
    return generateSessionId();
  }

  private setupSessionCleanup(): void {
    // Clean up expired sessions every 5 minutes
    setInterval(() => {
      const now = Date.now();
      for (const [sessionId, session] of this.sessions.entries()) {
        if (now - session.lastAccessed > this.sessionTimeout) {
          this.sessions.delete(sessionId);
        }
      }
    }, 5 * 60 * 1000);
  }

  /**
   * Check if a fingerprint has sufficient entropy
   */
  private hasSufficientEntropy(fingerprint: string): boolean {
    // In a real implementation, we would analyze the entropy data
    // For now, we'll use a simple heuristic based on fingerprint length
    // A real implementation would analyze mouse movements, key presses, etc.
    return fingerprint.length > this.minEntropyThreshold;
  }

  /**
   * Validate an HMAC-SHA256 request signature against the session's signing key
   */
  private async validateRequestSignature(req: Request, signature: string, sessionId: string): Promise<boolean> {
    const session = this.sessions.get(sessionId);
    if (!session) {
      return false;
    }
    return verifyRequestSignature({
      signingKey: session.signingKey,
      signature,
      method: req.method,
      path: req.originalUrl,
      timestamp: req.header('X-Timestamp'),
      body: (req as any).rawBody ?? '',
    });
  }

  public start(): void {
    this.app.listen(this.port, () => {
      console.log(`Perishable proxy server running on port ${this.port}`);
      console.log(`Rate limiting: ${this.rateLimiter.points} requests per ${this.rateLimiter.duration} seconds`);
      console.log(`Fingerprint validation: ${this.enableFingerprintValidation ? 'enabled' : 'disabled'}`);
      console.log(`Max sessions per fingerprint: ${this.maxSessionsPerFingerprint}`);
      console.log(`Entropy validation: ${this.enableEntropyValidation ? 'enabled' : 'disabled'}`);
      console.log(`JWT secret: ${this.jwtSecretSource === 'generated' ? 'generated for this process' : 'configured'}`);
      console.log(`CORS allowed origins: ${this.allowedOrigins.length > 0 ? this.allowedOrigins.join(', ') : 'none'}`);
    });
  }
}