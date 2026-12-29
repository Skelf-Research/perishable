export function parsePort(value: string): number {
  const port = Number(value);
  if (!/^\d+$/.test(value) || port < 1 || port > 65535) {
    throw new Error(
      `Invalid port ${JSON.stringify(value)}: expected an integer between 1 and 65535.`
    );
  }
  return port;
}

export function parsePortOrExit(value: string): number {
  try {
    return parsePort(value);
  } catch (error) {
    if (!(error instanceof Error)) throw error;
    console.error(error.message);
    process.exit(1);
  }
}
