try {
  var url = $request.url, obj = JSON.parse($response.body);
  if (url.indexOf("appconfig") > -1) {
    $persistentStore.write(Object.keys(obj.data || {}).join(","), "fhyx-keys");
    if (obj.data) { delete obj.data.activityConfig; }
  } else if (url.indexOf("checkdata") > -1) { obj.isshow = 0; obj.tjdata = {}; }
  $done({ body: JSON.stringify(obj) });
} catch (e) { $done({}); }
