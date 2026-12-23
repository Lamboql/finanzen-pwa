// Dateien der App (Verlauf, Einstellungen) im versteckten App-Ordner von Google Drive.
// Sie liegen im Konto des Nutzers und sind für andere nicht sichtbar.
const DRIVE = 'https://www.googleapis.com/drive/v3';
const UPLOAD = 'https://www.googleapis.com/upload/drive/v3';

async function pruefe(res) {
  if (!res.ok) {
    const body = await res.text().catch(() => '');
    throw new Error(`Drive HTTP ${res.status}: ${body.slice(0, 300) || '(leere Antwort)'}`);
  }
  return res;
}

async function dateiId(token, name) {
  const q = encodeURIComponent(`name='${name}' and trashed=false`);
  const res = await pruefe(await fetch(`${DRIVE}/files?spaces=appDataFolder&q=${q}&fields=files(id)`, {
    headers: { Authorization: `Bearer ${token}` }, cache: 'no-store',
  }));
  const json = await res.json();
  return json.files?.[0]?.id ?? null;
}

// Liefert { id, inhalt }. Ohne Datei ist beides null.
export async function ladeDatei(token, name) {
  const id = await dateiId(token, name);
  if (!id) return { id: null, inhalt: null };
  const res = await pruefe(await fetch(`${DRIVE}/files/${id}?alt=media`, {
    headers: { Authorization: `Bearer ${token}` }, cache: 'no-store',
  }));
  return { id, inhalt: await res.json() };
}

// Legt die Datei an oder überschreibt sie. Liefert die Datei-ID.
export async function speichereDatei(token, id, name, daten) {
  const inhalt = JSON.stringify(daten);
  if (id) {
    await pruefe(await fetch(`${UPLOAD}/files/${id}?uploadType=media`, {
      method: 'PATCH',
      headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
      body: inhalt,
    }));
    return id;
  }
  const grenze = `verlauf${Date.now()}`;
  const meta = { name, parents: ['appDataFolder'], mimeType: 'application/json' };
  const body = `--${grenze}\r\nContent-Type: application/json; charset=UTF-8\r\n\r\n${JSON.stringify(meta)}\r\n`
    + `--${grenze}\r\nContent-Type: application/json\r\n\r\n${inhalt}\r\n--${grenze}--`;
  const res = await pruefe(await fetch(`${UPLOAD}/files?uploadType=multipart&fields=id`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${token}`, 'Content-Type': `multipart/related; boundary=${grenze}` },
    body,
  }));
  return (await res.json()).id;
}

export async function ladeVerlauf(token) {
  const { id, inhalt } = await ladeDatei(token, 'verlauf.json');
  return { id, liste: Array.isArray(inhalt) ? inhalt : [] };
}

export const speichereVerlauf = (token, id, liste) => speichereDatei(token, id, 'verlauf.json', liste);
