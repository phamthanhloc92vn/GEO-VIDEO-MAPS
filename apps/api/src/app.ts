import { createContext } from './context.js';
import type { AppContext, ContextOverrides } from './context.js';
import type { Env } from './env.js';
import { ApiError } from './errors.js';
import { corsHeaders, errorResponse, json, preflight, withHeaders } from './http.js';
import { authorize, matchRoute } from './routes.js';

const SECURITY_HEADERS = { 'x-content-type-options': 'nosniff', 'referrer-policy': 'no-referrer' };

/**
 * The HTTP application: preflight -> route -> authorization -> handler, with every error turned
 * into a JSON `{ error: { code, message } }` and CORS headers added to every answer.
 */
export async function handleRequest(
  request: Request,
  env: Env,
  overrides: ContextOverrides = {},
  log: (message: string, extra?: Record<string, unknown>) => void = console.error,
): Promise<Response> {
  let ctx: AppContext;
  try {
    ctx = createContext(env, overrides);
  } catch (error) {
    log('context failed', { message: String(error) });
    return errorResponse(new ApiError(500, 'misconfigured', 'Máy chủ chưa được cấu hình đúng.'));
  }
  const url = new URL(request.url);
  let signed = false;
  let response: Response;
  try {
    if (request.method === 'OPTIONS')
      return withHeaders(preflight(request, ctx.config), SECURITY_HEADERS);

    const match = matchRoute(request.method, url.pathname);
    if (match === null) {
      throw new ApiError(404, 'not_found', 'Không có đường dẫn này.');
    }
    if ('allow' in match) {
      const err = new ApiError(
        405,
        'method_not_allowed',
        'Phương thức không được hỗ trợ cho đường dẫn này.',
      );
      response = withHeaders(errorResponse(err), { allow: match.allow.join(', ') });
    } else {
      const rr = { request, url, params: match.params, ctx };
      signed = await authorize(match.route, rr);
      response = await match.route.handler(rr);
    }
  } catch (error) {
    if (error instanceof ApiError) {
      response = errorResponse(error);
    } else {
      log('unhandled error', {
        path: url.pathname,
        message: String(error),
        stack: (error as Error)?.stack,
      });
      response = json(
        { error: { code: 'internal_error', message: 'Lỗi máy chủ. Thử lại sau.' } },
        { status: 500 },
      );
    }
  }
  return withHeaders(response, {
    ...SECURITY_HEADERS,
    ...corsHeaders(request, ctx.config, signed),
  });
}
