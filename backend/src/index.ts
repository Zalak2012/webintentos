import { routeRequest } from './router';
import type { WorkerEnv } from './types';

export default {
  async fetch(request: Request, env: WorkerEnv): Promise<Response> {
    return routeRequest(request, env);
  },
};
