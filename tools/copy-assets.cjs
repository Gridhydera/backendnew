const fs = require('node:fs');
const path = require('node:path');

fs.cpSync('assets', 'dist/assets', { recursive: true });
const fuelPricesSrc = path.join('prisma', 'demo-fuel-prices.json');
if (fs.existsSync(fuelPricesSrc)) {
  fs.mkdirSync(path.join('dist', 'prisma'), { recursive: true });
  fs.copyFileSync(fuelPricesSrc, path.join('dist', 'prisma', 'demo-fuel-prices.json'));
}
