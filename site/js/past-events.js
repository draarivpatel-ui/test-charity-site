// Hides events whose day has passed, in case the daily rebuild has not run yet
// (it runs a few minutes after midnight). It touches only the event entries the
// build made (data-event-date) and uses the charity's time zone, written on the
// script tag as data-tz, never the visitor's own. With JavaScript off the page
// shows what the last rebuild wrote.
(function () {
  var script = document.currentScript;
  var tz = script && script.getAttribute('data-tz');
  if (!tz) return;
  var today;
  try {
    var parts = new Intl.DateTimeFormat('en-US', { timeZone: tz, year: 'numeric', month: '2-digit', day: '2-digit' }).formatToParts(new Date());
    var get = function (t) { for (var i = 0; i < parts.length; i++) if (parts[i].type === t) return parts[i].value; return ''; };
    today = get('year') + '-' + get('month') + '-' + get('day');
  } catch (e) { return; }
  var run = function () {
    var items = document.querySelectorAll('[data-event-date]');
    for (var i = 0; i < items.length; i++) {
      if (items[i].getAttribute('data-event-date') < today) items[i].hidden = true;
    }
  };
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', run); else run();
})();
