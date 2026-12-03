import {bad} from '../management.mjs';

export async function handleFtpRoutes({req, url, ftp, body, send, admin, audit}) {
  if (url.pathname !== '/api/ftp' && !url.pathname.startsWith('/api/ftp/')) return false;
  admin();
  const ep = url.pathname.slice('/api/ftp'.length);
  if (req.method === 'GET' && (!ep || ep === '/status')) {
    send(200, await ftp.status());
    return true;
  }
  if (req.method === 'GET' && ep === '/logs') {
    send(200, await ftp.logs(url.searchParams.get('lines')));
    return true;
  }
  if (req.method === 'POST') {
    const b = await body(req);
    if (b.confirm !== true) throw bad('Confirm the FTP management operation');
    if (ep === '/accounts/create') { const r = await ftp.createAccount(b); await audit('ftp.account.created'); send(201, r); return true; }
    if (ep === '/accounts/update') { const r = await ftp.updateAccount(b); await audit('ftp.account.updated'); send(200, r); return true; }
    if (ep === '/accounts/delete') { const r = await ftp.deleteAccount(b.username); await audit('ftp.account.deleted'); send(200, r); return true; }
    if (ep === '/config') { const r = await ftp.updateConfig(b); await audit('ftp.config.updated'); send(200, r); return true; }
    if (ep === '/service') { const r = await ftp.serviceAction(b.action); await audit('ftp.service.' + b.action); send(200, r); return true; }
  }
  throw bad('Unknown FTP endpoint', 404);
}
