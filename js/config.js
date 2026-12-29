// Datenquelle: Google Sheet, nur Lesezugriff über die Sheets-API.
// Das Sheet muss NICHT öffentlich sein. Zugriff hat das Google-Konto, mit dem man sich anmeldet.
export const SHEET = {
  id: '1ynWlUKAa7AwAaulJBSXL9ciSstqVXUWtSKp9L7wK8GE',
  tab: 'Tabellenblatt1',
  // Blatt mit einem Gesamtwert je Monat, gefüllt von sheet-skript/sichern.gs. Darf fehlen.
  monatswerteTab: 'Monatswerte',
  // Käufe für die Haltefristen sowie Gebühr und Zahltag der Bausparverträge. Beide Blätter dürfen fehlen.
  kaeufeTab: 'Käufe',
  bausparTab: 'Bausparen',
  // Stand, Rate und Zahltag der Altersvorsorge sowie Länderanteile der ETFs. Beide Blätter dürfen fehlen.
  alterTab: 'Altersvorsorge',
  regionenTab: 'Regionen',
  // Ab diesem Monat trägt das Skript Käufe ein. Frühere Monate werden nicht geprüft.
  ersterKaufmonat: '2027-01',
  // OAuth-Client-ID vom Typ "Webanwendung" aus der Google Cloud Console.
  // Die Client-ID ist kein Geheimnis. Ohne sie zeigt die App einen Fehler.
  clientId: '571445690185-gp42mugki130mce3kqrtbttbh1at1p43.apps.googleusercontent.com',
  // Positionen, die unter "Altersvorsorge" erscheinen (nicht bei ETFs oder Einzelaktien).
  // Es reicht der Anfang oder das Ende des Namens, z. B. "Beispiel Altersvorsorge".
  altersvorsorge: ['AVD', 'Altersvorsorge'],
};
