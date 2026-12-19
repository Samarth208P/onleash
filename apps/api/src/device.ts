// Untrusted display hint. Never use this to identify or authorize a session.
export function deviceLabel(agent = '') {
  if (/Android/i.test(agent)) return 'Android';
  if (/iPhone/i.test(agent)) return 'iPhone';
  if (/iPad/i.test(agent)) return 'iPad';
  if (/Macintosh/i.test(agent)) return 'Mac';
  if (/Windows/i.test(agent)) return 'Windows';
  if (/CrOS/i.test(agent)) return 'ChromeOS';
  if (/Linux/i.test(agent)) return 'Linux';
  return 'Unknown device';
}
