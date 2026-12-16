import type { IncomingMessage as Request, ServerResponse as Response } from 'node:http';

/** How long a request other than an audio upload may take to arrive (Node's own limit). */
const USUAL_LIMIT_MS = 5 * 60_000;
/** After the answer: how long the rest of a request nobody reads may keep coming. */
const AFTER_ANSWER_MS = 10_000;

/** An audio file on its way: the only request that may take an hour (see main.ts). */
const isAudioUpload = (req: Request): boolean =>
  req.method === 'PUT' && req.url?.startsWith('/sync/recordings/') === true && !/json|x-www-form-urlencoded/i.test(req.headers['content-type'] ?? '');

/**
 * Cuts off requests that arrive too slowly. The server allows an hour, for
 * recordings sent over a weak phone signal. Without this, anyone could keep
 * connections open that long, without even signing in. An upload that is
 * refused (its answer is sent before the file has arrived) is cut off too.
 */
export function limitSlowRequests(usualLimitMs = USUAL_LIMIT_MS, afterAnswerMs = AFTER_ANSWER_MS) {
  return (req: Request, res: Response, next: () => void) => {
    // (Kept: the request lets go of it once it is answered.)
    const { socket } = req;
    const cutOffAfter = (ms: number) => {
      const timer = setTimeout(() => {
        if (!req.complete) socket.destroy();
      }, ms);
      timer.unref();
      req.once('close', () => clearTimeout(timer));
    };
    if (!isAudioUpload(req)) cutOffAfter(usualLimitMs);
    res.once('finish', () => {
      if (!req.complete) cutOffAfter(afterAnswerMs);
    });
    next();
  };
}
