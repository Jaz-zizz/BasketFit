// Counts repeat use (#18) with a random id kept only on this device. Nothing else is sent.
const ID_KEY = 'basketfit:visitor-id';
const SENT_KEY = 'basketfit:last-list-day';

// Returns the id to send, or null when today is already recorded.
export function visitorToRecord(storage, today, createId) {
  if (storage.getItem(SENT_KEY) === today) return null;
  let id = storage.getItem(ID_KEY);
  if (!id) {
    id = createId();
    storage.setItem(ID_KEY, id);
  }
  return id;
}

export function markRecorded(storage, today) {
  storage.setItem(SENT_KEY, today);
}
