// Each session owns exactly one Electron blocker. Presentation and a timer
// can overlap, and either can end without releasing the other.
module.exports = function awakeSession(power, onExpire=()=>{}) {
  let id,timer;
  function stop() {
    clearTimeout(timer);
    if (id!==undefined && power.isStarted(id)) power.stop(id);
    id=undefined;
  }
  return {
    get active() { return id!==undefined && power.isStarted(id); },
    start(milliseconds) {
      stop();
      id=power.start('prevent-display-sleep');
      if (milliseconds) timer=setTimeout(()=>{stop();onExpire();},milliseconds);
    },
    stop
  };
};
