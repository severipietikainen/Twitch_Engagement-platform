// gameQueue.js
// Runs game events one at a time, in the order they were enqueued.
// The queue knows nothing about Twitch, the database or the overlay:
// index.js passes in the functions that do the actual work.

const queue = [];
let processing = false;

// item: { durationMs, onStart, onDone }
//   onStart() runs when the event reaches the front of the queue (e.g. send the animation to the overlay)
//   onDone()  runs durationMs later (e.g. record the result and reply in chat)
function enqueue(item) {
  if (
    !item ||
    !Number.isFinite(item.durationMs) ||
    item.durationMs < 0 ||
    typeof item.onStart !== 'function' ||
    typeof item.onDone !== 'function'
  ) {
    throw new TypeError('enqueue expects { durationMs, onStart, onDone }');
  }

  queue.push(item);
  processNext();
}

function processNext() {
  if (processing || queue.length === 0) return;

  processing = true;
  const item = queue.shift();

  try {
    item.onStart();
  } catch (error) {
    console.error('gameQueue: onStart failed:', error);
  }

  setTimeout(() => {
    try {
      item.onDone();
    } catch (error) {
      console.error('gameQueue: onDone failed:', error);
    }

    // Must always run, even if onDone threw, otherwise the queue stays stuck.
    processing = false;
    processNext();
  }, item.durationMs);
}

module.exports = { enqueue };