// Only copy a server-generated reference into shopper-facing errors, never the response body.
export function withReference(message: string, response?: Response | null) {
  const id = response?.headers.get('X-Request-Id');
  return id ? message + ' Reference ' + id : message;
}

export function offline() {
  return navigator.onLine === false;
}

// Network failures can throw arbitrary browser text. Only display messages we wrote.
export class RequestError extends Error {
  constructor(message: string, response?: Response | null) {
    super(withReference(message, response));
  }
}
