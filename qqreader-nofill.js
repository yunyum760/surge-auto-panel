// QQ阅读激励广告无填充：回 SDK 认的无填充错误码，而不是空字典
const url = $request.url;
let body;
if (url.includes('/api/ad/union/sdk/get_ads')) {
  body = JSON.stringify({
    request_id: 'F5617E54-3FF4-4052-9B09-4227D09B5105',
    status_code: 20001,
    reason: 112,
    desc: 'no ads'
  });
} else {
  // 优量汇 ii.gdt.qq.com/gdt_inner_view
  body = JSON.stringify({ ret: 102006, msg: 'no ads' });
}
$done({
  response: {
    status: 200,
    headers: { 'Content-Type': 'application/json' },
    body: body
  }
});
