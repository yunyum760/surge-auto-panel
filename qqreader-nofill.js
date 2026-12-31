// QQ阅读激励广告无填充：响应回来时改成 SDK 认的无填充错误码，保留原响应结构
const url = $request.url;
let body;
try { body = JSON.parse($response.body); } catch (e) { body = {}; }
if (url.includes('/api/ad/union/sdk/get_ads')) {
  body = {
    request_id: body.request_id || 'F5617E54-3FF4-4052-9B09-4227D09B5105',
    status_code: 20001,
    reason: 112,
    desc: 'no ads'
  };
} else {
  // 优量汇 ii.gdt.qq.com/gdt_inner_view：只改 ret，其余字段保留
  body.ret = 102006;
}
$done({ body: JSON.stringify(body) });
