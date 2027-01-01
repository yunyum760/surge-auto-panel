try {
  var body = $response.body || "";
  var info = $request.url.split("?")[0] + " len=" + body.length + " head=" + body.slice(0, 600);
  $persistentStore.write(info, "fhyx-diag");
} catch (e) { $persistentStore.write("err " + e, "fhyx-diag"); }
$done({});
