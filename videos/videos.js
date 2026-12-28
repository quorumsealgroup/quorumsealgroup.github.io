/* QSG Video Briefing Library — chapter seeking for the native HTML5 player. Same-origin only. */
(function () {
  "use strict";
  var player = document.getElementById("video-01-player");
  if (!player) return;
  var links = document.querySelectorAll(".videos-chapter-list a[data-seek]");
  Array.prototype.forEach.call(links, function (link) {
    link.addEventListener("click", function (event) {
      var seconds = Number(link.getAttribute("data-seek"));
      if (!isFinite(seconds) || seconds < 0) return;
      event.preventDefault();
      try {
        player.currentTime = seconds;
      } catch (e) {
        return;
      }
      player.focus({ preventScroll: true });
      var playResult = player.play();
      if (playResult && typeof playResult.catch === "function") {
        playResult.catch(function () {});
      }
    });
  });
})();
