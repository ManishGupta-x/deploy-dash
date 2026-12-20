const os = require('os');
const path = require('path');
const fs = require('fs');

// Existing machine entries are plain address strings.
function sshArgs(machine, { checkFile = false } = {}) {
  if (machine === 'local') return null;
  const { address, port, keyPath } = typeof machine === 'string' ? { address: machine } : machine || {};
  if (typeof address !== 'string' || !/^[\w.][\w.-]*@[\w][\w.-]*$/.test(address))
    throw new Error('Use user@host or local for the address.');
  const args = ['-o', 'BatchMode=yes', '-o', 'ConnectTimeout=10', '-o', 'StrictHostKeyChecking=yes'];
  if (port !== undefined) {
    if (!Number.isInteger(port) || port < 1 || port > 65535) throw new Error('Invalid SSH port.');
    args.push('-p', String(port));
  }
  if (keyPath !== undefined) {
    if (typeof keyPath !== 'string' || !/^(?:~?\/|[A-Za-z]:[\\/])/.test(keyPath) || /[\r\n\0]|PRIVATE KEY|\.pub$/i.test(keyPath))
      throw new Error('Enter a private key file path starting with ~/ or / on the dashboard server.');
    const file = keyPath.startsWith('~/') ? path.join(os.homedir(), keyPath.slice(2)) : keyPath;
    if (checkFile) checkKeyFile(file);
    args.push('-i', file, '-o', 'IdentitiesOnly=yes');
  }
  return [...args, address];
}

function checkKeyFile(file) {
  try {
    fs.accessSync(file, fs.constants.R_OK);
    if (!fs.statSync(file).isFile()) throw new Error();
  } catch {
    throw new Error('Cannot read the SSH key file on the dashboard server.');
  }
}

module.exports = { sshArgs };
