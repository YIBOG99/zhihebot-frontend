export function accountDisplayName(user: { displayName?: string | null; username?: string | null }) {
  const nickname = user.displayName?.trim();
  if (nickname) return nickname;
  const username = user.username?.trim();
  return username && !/^u_[a-z0-9]+$/i.test(username) ? username : '个人账户';
}
