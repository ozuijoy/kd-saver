const UA = 'Mozilla/5.0 (iPhone; CPU iPhone OS 16_6 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/16.6 Mobile/15E148 Safari/604.1';
const url = 'https://kph1tf76.m.chenzhongtech.com/fw/photo/3x78vnu5x2unmbm?photoId=3x78vnu5x2unmbm';
const res = await fetch(url, { headers: { 'User-Agent': UA, 'Accept':'text/html,*/*', 'Accept-Language':'zh-CN,zh;q=0.9' } });
const html = await res.text();
const un = html.replace(/\\u002F/gi,'/').replace(/\\\//g,'/');
console.log('status', res.status, 'bytes', html.length);
console.log('has INIT_STATE:', /INIT_STATE/.test(html));
const mp4 = un.match(/https?:\/\/[^\s"'\\]+?\.mp4[^\s"'\\]*/g) || [];
console.log('raw mp4 count:', mp4.length);
for (const m of mp4.slice(0,4)) console.log('  mp4:', m.slice(0,120));
const jpg = un.match(/https?:\/\/[^\s"'\\]+?\.(?:jpe?g|png)[^\s"'\\]*/g) || [];
console.log('raw img count:', jpg.length);
// show hosts present
const hosts = [...new Set((un.match(/https?:\/\/[^/"]+/g)||[]).map(h=>h.replace(/https?:\/\//,'')))];
console.log('hosts:', hosts.slice(0,15).join(' | '));
