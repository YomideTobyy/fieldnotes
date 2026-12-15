// Reading answers typed in a terminal, for the account scripts
// (platform-owner.ts on your computer, reset-owner-password.ts on the server).

/** Reads a line from the terminal without showing what is typed (for passwords). */
export function askHidden(question: string): Promise<string> {
  return new Promise((resolvePromise, reject) => {
    const input = process.stdin;
    if (!input.isTTY) {
      reject(new Error('This needs a terminal to type the password in.'));
      return;
    }
    process.stdout.write(question);
    input.setRawMode(true);
    input.resume();
    input.setEncoding('utf8');
    let typed = '';
    const onData = (chunk: string) => {
      for (const char of chunk) {
        if (char === '\r' || char === '\n') {
          input.setRawMode(false);
          input.pause();
          input.off('data', onData);
          process.stdout.write('\n');
          resolvePromise(typed);
          return;
        }
        if (char === '\u0003') {
          // Ctrl+C
          input.setRawMode(false);
          process.stdout.write('\n');
          process.exit(130);
        }
        if (char === '\u007f' || char === '\b') typed = typed.slice(0, -1);
        else typed += char;
      }
    };
    input.on('data', onData);
  });
}

/** Reads a line from the terminal, shown as it is typed (for an email address). */
export function askLine(question: string): Promise<string> {
  return new Promise((resolvePromise, reject) => {
    const input = process.stdin;
    if (!input.isTTY) {
      reject(new Error('This needs a terminal to type in.'));
      return;
    }
    process.stdout.write(question);
    input.resume();
    input.setEncoding('utf8');
    let typed = '';
    const onData = (chunk: string) => {
      typed += chunk;
      const end = typed.search(/[\r\n]/);
      if (end === -1) return;
      input.pause();
      input.off('data', onData);
      resolvePromise(typed.slice(0, end));
    };
    input.on('data', onData);
  });
}
