'use strict';

// Host deployment writes a unique request token. Workers acknowledge only
// between jobs, then refuse new work until the request disappears.
const fs = require('fs');
const path = require('path');

function maintenanceRequested(worker, dir = '/runtime') {
  const request = path.join(dir, 'deploy-maintenance.request');
  let token;
  try {
    token = fs.readFileSync(request, 'utf8').trim();
  } catch (error) {
    if (error.code === 'ENOENT') return false;
    throw error;
  }
  if (!/^[a-f0-9]{32}$/.test(token)) return true;
  const ack = path.join(dir, 'deploy-maintenance.' + worker + '.ack');
  try {
    if (fs.readFileSync(ack, 'utf8').trim() === token) return true;
  } catch (error) {
    if (error.code !== 'ENOENT') throw error;
  }
  const temp = ack + '.' + process.pid + '.tmp';
  fs.writeFileSync(temp, token);
  fs.renameSync(temp, ack);
  return true;
}

module.exports = { maintenanceRequested };
