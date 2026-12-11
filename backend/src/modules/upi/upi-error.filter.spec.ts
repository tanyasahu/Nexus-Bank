import { ArgumentsHost, BadRequestException, ForbiddenException } from '@nestjs/common';
import { BankingRuleError } from '../banking/common/rule-error';
import { UpiErrorFilter } from './upi-error.filter';

/** UPI error envelope (TD §5 "Errors"): extras copied under `details`, top level kept for the web. */
function run(e: unknown) {
  const res = { status: jest.fn().mockReturnThis(), json: jest.fn() };
  const host = { switchToHttp: () => ({ getResponse: () => res }) } as unknown as ArgumentsHost;
  new UpiErrorFilter().catch(e as never, host);
  return { status: res.status.mock.calls[0][0], body: res.json.mock.calls[0][0] };
}

describe('UpiErrorFilter', () => {
  it('rule error extras appear under details and stay at the top level', () => {
    const r = run(new BankingRuleError('UPI_PIN_INVALID', 'Incorrect UPI PIN.', { attemptsLeft: 2 }));
    expect(r.status).toBe(422);
    expect(r.body).toEqual({ statusCode: 422, error: 'Unprocessable Entity', code: 'UPI_PIN_INVALID', message: 'Incorrect UPI PIN.', attemptsLeft: 2, details: { attemptsLeft: 2 } });
  });

  it('no extras → empty details', () => {
    expect(run(new BankingRuleError('SAME_ACCOUNT', 'x')).body.details).toEqual({});
  });

  it('keeps code on a 403 and validation message arrays', () => {
    expect(run(new ForbiddenException({ statusCode: 403, error: 'Forbidden', code: 'NOT_ACTIVATED', message: 'm' })).body).toEqual({
      statusCode: 403, error: 'Forbidden', code: 'NOT_ACTIVATED', message: 'm', details: {},
    });
    const v = run(new BadRequestException(['a', 'b']));
    expect(v).toEqual({ status: 400, body: { statusCode: 400, error: 'Bad Request', message: ['a', 'b'], details: {} } });
  });

  it('a string response becomes the standard envelope', () => {
    expect(run(new ForbiddenException('nope')).body).toEqual({ statusCode: 403, error: 'Forbidden', message: 'nope', details: {} });
  });
});
