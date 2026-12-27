import { WeatherService } from '../src/modules/genie/weather.js';

// HTTP and MCP tests must never depend on the network or today's conditions.
vi.spyOn(WeatherService.prototype, 'forCity').mockResolvedValue(undefined);
