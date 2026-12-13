const fs=require('node:fs');
fs.cpSync('assets','dist/assets',{recursive:true});
