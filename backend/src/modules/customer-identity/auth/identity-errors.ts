import { HttpException, HttpStatus } from '@nestjs/common';

const ERROR_NAMES: Record<number, string> = {
  400: 'Bad Request',
  401: 'Unauthorized',
  403: 'Forbidden',
  429: 'Too Many Requests',
  503: 'Service Unavailable',
};

/** A 4xx/5xx in the project's error shape `{statusCode, error, code, message}`. */
export const coded = (status: number, code: string, message: string) =>
  new HttpException({ statusCode: status, error: ERROR_NAMES[status] ?? HttpStatus[status] ?? 'Error', code, message }, status);

export const identityUnavailable = () =>
  coded(503, 'IDENTITY_PROVIDER_UNAVAILABLE', 'Sign-in is unavailable right now. Please try again in a few minutes.');
