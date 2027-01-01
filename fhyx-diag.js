try {
  var body = $response.body || "";
  console.log("凤凰诊断2 " + $request.url.split("?")[0] + " len=" + body.length + " head=" + body.slice(0, 400).replace(/\s+/g, " "));
} catch (e) { console.log("凤凰诊断2错误 " + e); }
$done({});
