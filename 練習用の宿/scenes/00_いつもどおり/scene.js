const { usual, BASE } = require('../../lib/mails.js');
module.exports = Object.assign({}, BASE, { start: '2027-02-08 09:00', mails: usual() });
