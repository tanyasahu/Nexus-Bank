import { ArgumentsHost, Catch, ExceptionFilter, HttpException } from '@nestjs/common';
import type { Response } from 'express';

const ENVELOPE = new Set(['statusCode', 'error', 'code', 'message', 'details']);

/**
 * UPI-only error envelope (TD §5 "Errors"). Nest's default body is kept as is,
 * and any extra fields (attemptsLeft, lockedUntil, status...) are also copied
 * under `details`, where the mobile app reads them. The extras stay at the top
 * level too: the web frontend and the other modules read them there, so the
 * global shape is deliberately unchanged.
 */
@Catch(HttpException)
export class UpiErrorFilter implements ExceptionFilter {
  catch(e: HttpException, host: ArgumentsHost) {
    const status = e.getStatus();
    const raw = e.getResponse();
    const body: Record<string, unknown> =
      typeof raw === 'object' && raw !== null ? { ...(raw as Record<string, unknown>) } : { statusCode: status, message: raw };
    if (body.statusCode === undefined) body.statusCode = status;
    if (body.error === undefined && typeof raw !== 'object') body.error = defaultError(e);
    const details: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(body)) if (!ENVELOPE.has(k)) details[k] = v;
    body.details = details;
    host.switchToHttp().getResponse<Response>().status(status).json(body);
  }
}

/** Nest's reason phrase for a string-response exception, e.g. ForbiddenException → 'Forbidden'. */
function defaultError(e: HttpException) {
  return e.name.replace(/Exception$/, '').replace(/([a-z])([A-Z])/g, '$1 $2');
}
