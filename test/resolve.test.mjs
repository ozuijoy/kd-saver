import { resolve, detectPlatform } from '../shared/kd-core.js';

const KS =
  'https://kph1tf76.m.chenzhongtech.com/fw/photo/3x78vnu5x2unmbm?photoId=3x78vnu5x2unmbm';

console.log('detect(KS) =', detectPlatform(KS));
try {
  const r = await resolve(KS);
  console.log('\n=== KUAISHOU RESULT ===');
  console.log('platform:', r.platform, '| id:', r.id);
  console.log('title:', (r.title || '').slice(0, 60));
  for (const m of r.media) console.log('   ', m.type, m.ext, '->', m.url.slice(0, 110));
} catch (e) {
  console.log('KUAISHOU ERROR:', e.message);
}
