export function authErrorMessage(error, action) {
  const message = typeof error?.message === "string" ? error.message.trim() : "";
  // Never surface raw provider errors (e.g. Supabase's
  // "Unsupported provider: provider is not enabled") to users.
  if (/unsupported provider|provider is not enabled/i.test(message)) {
    return "That sign-in option isn't available right now. Please sign in with your email and password instead.";
  }
  if (message && message !== "{}" && message !== "[object Object]") return message;

  const details = [];
  if (typeof error?.code === "string" && error.code.trim()) details.push(error.code.trim());
  if (Number.isInteger(error?.status)) details.push(`HTTP ${error.status}`);

  const reason = details.length ? ` (${details.join(", ")})` : "";
  return `Could not ${action}${reason}. Try again, or use Forgot password if you may already have an account.`;
}

export function signupSessionError(user) {
  if (Array.isArray(user?.identities) && user.identities.length === 0) {
    return "An account with this email may already exist. Sign in, or choose Forgot password to reset your password.";
  }
  return "Please confirm your email to continue.";
}