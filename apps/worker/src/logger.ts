/** Where the worker writes what it is doing. Tests pass a silent one. */
export interface Logger {
  info(message: string): void;
  warn(message: string): void;
  error(message: string): void;
}

/** One line per event, with a timestamp: easy to read and to search. */
export const consoleLogger: Logger = {
  info: (message) => console.log(`${new Date().toISOString()} INFO  ${message}`),
  warn: (message) => console.warn(`${new Date().toISOString()} WARN  ${message}`),
  error: (message) => console.error(`${new Date().toISOString()} ERROR ${message}`),
};

export const silentLogger: Logger = { info() {}, warn() {}, error() {} };
