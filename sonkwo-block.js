console.log("杉果开屏拦截命中: " + $request.url.split("?")[0]);
$done({ body: JSON.stringify({ success: true, data: {} }) });
