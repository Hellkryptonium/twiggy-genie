import { HealthController } from './health.controller.js';
import { HealthService } from './health.service.js';

it('returns a healthy status', () =>
  expect(new HealthController(new HealthService()).getHealth()).toEqual({
    status: 'ok',
  }));
