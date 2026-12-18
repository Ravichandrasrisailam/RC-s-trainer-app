// Lightweight routing for the public/auth surface. The signed-in app uses
// in-app tabs, so only these paths are real URLs; anything else is a 404.
const AUTH_ROUTES = {
  "/": "register",
  "/signup": "register",
  "/login": "login",
  "/reset": "reset",
};

const MODE_PATHS = {
  register: "/signup",
  login: "/login",
  reset: "/reset",
};

export function authModeFromPath(pathname) {
  return AUTH_ROUTES[pathname] ?? null;
}

export function pathForAuthMode(mode) {
  return MODE_PATHS[mode] ?? "/";
}

export function isKnownPath(pathname) {
  return pathname in AUTH_ROUTES;
}
