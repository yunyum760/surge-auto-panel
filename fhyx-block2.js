try {
  var obj = JSON.parse($response.body);
  if (obj && obj.data) { delete obj.data.activityConfig; }
  $persistentStore.write("hit " + new Date().toISOString(), "fhyx-block");
  $done({ body: JSON.stringify(obj) });
} catch (e) { $done({}); }
