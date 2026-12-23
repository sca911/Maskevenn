<?php
// Innlogging for den frivillige sikkerhetskopien i Google Disk.
// Brukerens nøkkel hos Google ligger kryptert i databasen og sendes aldri til telefonen. Telefonen har bare en
// tilfeldig kode i en informasjonskapsel, og får låne en nøkkel som varer en time og bare gjelder appens egen
// mappe. Prosjektene går rett fra telefonen til Google og er aldri innom her.
// Oppsettet ligger utenfor nettsiden, i maskevenn-privat/oppsett.php, og skrives av utrullingen.
declare(strict_types=1);

const OMFANG = 'https://www.googleapis.com/auth/drive.appdata';
const INNLOGGET = '__Host-maskevenn';
const UNDERVEIS = '__Host-maskevenn-start';
const ET_AR = 31536000;
const GLEMMES = 17280000; // 200 dager. Google stenger selv nøkler som ikke er brukt på seks måneder.

function svar(int $kode, array $data): void
{
    http_response_code($kode);
    header('Content-Type: application/json; charset=utf-8');
    echo json_encode($data);
    exit;
}

function tilbake(string $hvordan): void
{
    header('Location: ./?disk=' . $hvordan, true, 303);
    exit;
}

function kapsel(string $navn, string $verdi, int $sekunder, string $hvem): void
{
    setcookie($navn, $verdi, [
        'expires' => $verdi === '' ? 1 : time() + $sekunder,
        'path' => '/', 'secure' => true, 'httponly' => true, 'samesite' => $hvem,
    ]);
}

function lesOppsett(): ?array
{
    $fil = getenv('MASKEVENN_OPPSETT') ?: dirname(__DIR__) . '/maskevenn-privat/oppsett.php';
    $o = @is_file($fil) ? include $fil : null;
    if (!is_array($o)) {
        return null;
    }
    foreach (['google_id', 'google_hemmelig', 'adresse', 'dsn', 'db_bruker'] as $felt) {
        if (($o[$felt] ?? '') === '') {
            return null;
        }
    }
    return $o + [
        'db_passord' => '',
        'google_inn' => 'https://accounts.google.com/o/oauth2/v2/auth',
        'google_nokkel' => 'https://oauth2.googleapis.com/token',
        'google_trekk' => 'https://oauth2.googleapis.com/revoke',
    ];
}

function database(array $o): PDO
{
    $db = new PDO($o['dsn'], $o['db_bruker'], $o['db_passord'], [
        PDO::ATTR_ERRMODE => PDO::ERRMODE_EXCEPTION, PDO::ATTR_EMULATE_PREPARES => false, PDO::ATTR_TIMEOUT => 5,
    ]);
    $db->exec('CREATE TABLE IF NOT EXISTS maskevenn_innlogging (id CHAR(64) NOT NULL PRIMARY KEY, nokkel TEXT NOT NULL, brukt BIGINT NOT NULL)');
    return $db;
}

// Databasen alene er ikke nok til å lese nøklene: krypteringsnøkkelen lages av hemmeligheten i oppsettet.
function kryptering(array $o): string
{
    return hash_hkdf('sha256', $o['google_hemmelig'], 32, 'maskevenn-innlogging-1');
}

function las(string $tekst, string $id, array $o): string
{
    $iv = random_bytes(12);
    $merke = '';
    $kryptert = openssl_encrypt($tekst, 'aes-256-gcm', kryptering($o), OPENSSL_RAW_DATA, $iv, $merke, $id);
    if ($kryptert === false) {
        throw new RuntimeException('kryptering');
    }
    return base64_encode($iv . $merke . $kryptert);
}

function lasOpp(string $last, string $id, array $o): ?string
{
    $r = (string) base64_decode($last, true);
    if (strlen($r) < 29) {
        return null;
    }
    $tekst = openssl_decrypt(substr($r, 28), 'aes-256-gcm', kryptering($o), OPENSSL_RAW_DATA, substr($r, 0, 12), substr($r, 12, 16), $id);
    return $tekst === false ? null : $tekst;
}

// Gir [svarkode, svar]. Koden er 0 når Google ikke svarte.
function google(string $url, array $felter): array
{
    $c = curl_init($url);
    curl_setopt_array($c, [
        CURLOPT_POSTFIELDS => http_build_query($felter), CURLOPT_RETURNTRANSFER => true,
        CURLOPT_CONNECTTIMEOUT => 6, CURLOPT_TIMEOUT => 20, CURLOPT_FOLLOWLOCATION => false,
    ]);
    $tekst = curl_exec($c);
    $kode = (int) curl_getinfo($c, CURLINFO_RESPONSE_CODE);
    $data = json_decode((string) $tekst, true);
    return [$kode, is_array($data) ? $data : []];
}

function tilfeldig(): string
{
    return rtrim(strtr(base64_encode(random_bytes(32)), '+/', '-_'), '=');
}

function start(array $o): void
{
    $state = tilfeldig();
    $bevis = tilfeldig();
    kapsel(UNDERVEIS, "$state.$bevis", 900, 'Lax');
    header('Location: ' . $o['google_inn'] . '?' . http_build_query([
        'client_id' => $o['google_id'], 'redirect_uri' => $o['adresse'] . 'konto.php', 'response_type' => 'code',
        'scope' => OMFANG, 'state' => $state, 'access_type' => 'offline', 'prompt' => 'consent',
        'code_challenge' => rtrim(strtr(base64_encode(hash('sha256', $bevis, true)), '+/', '-_'), '='),
        'code_challenge_method' => 'S256',
    ]), true, 303);
    exit;
}

// Google sender brukeren hit etter innloggingen.
function ferdig(array $o): void
{
    [$state, $bevis] = explode('.', (string) ($_COOKIE[UNDERVEIS] ?? '')) + ['', ''];
    kapsel(UNDERVEIS, '', 0, 'Lax');
    if ($state === '' || !is_string($_GET['state'] ?? null) || !hash_equals($state, $_GET['state'])) {
        tilbake('feil');
    }
    if (!is_string($_GET['code'] ?? null)) {
        tilbake(($_GET['error'] ?? '') === 'access_denied' ? 'avbrutt' : 'feil');
    }
    [$kode, $g] = google($o['google_nokkel'], [
        'grant_type' => 'authorization_code', 'code' => $_GET['code'], 'code_verifier' => $bevis,
        'client_id' => $o['google_id'], 'client_secret' => $o['google_hemmelig'], 'redirect_uri' => $o['adresse'] . 'konto.php',
    ]);
    if ($kode !== 200 || ($g['refresh_token'] ?? '') === '') {
        error_log('Maskevenn: innlogging feilet, ' . $kode . ' ' . ($g['error'] ?? ''));
        tilbake('feil');
    }
    if (!in_array(OMFANG, explode(' ', $g['scope'] ?? ''), true)) {
        tilbake('avbrutt');
    }
    $db = database($o);
    $hemmelig = tilfeldig();
    $id = hash('sha256', $hemmelig);
    $db->prepare('INSERT INTO maskevenn_innlogging (id, nokkel, brukt) VALUES (?, ?, ?)')->execute([$id, las($g['refresh_token'], $id, $o), time()]);
    $db->prepare('DELETE FROM maskevenn_innlogging WHERE id = ? OR brukt < ?')->execute([innlogget(), time() - GLEMMES]);
    kapsel(INNLOGGET, $hemmelig, ET_AR, 'Strict');
    tilbake('ok');
}

// Databasen kjenner bare avtrykket av koden på telefonen, så en kopi av den kan ikke brukes til å logge inn.
function innlogget(): string
{
    $kode = $_COOKIE[INNLOGGET] ?? '';
    return is_string($kode) && $kode !== '' ? hash('sha256', $kode) : '';
}

function brukerensNokkel(PDO $db, string $id, array $o): ?string
{
    $s = $db->prepare('SELECT nokkel FROM maskevenn_innlogging WHERE id = ?');
    $s->execute([$id]);
    $last = $s->fetchColumn();
    return is_string($last) ? lasOpp($last, $id, $o) : null;
}

function glem(PDO $db, string $id): void
{
    $db->prepare('DELETE FROM maskevenn_innlogging WHERE id = ?')->execute([$id]);
    kapsel(INNLOGGET, '', 0, 'Strict');
}

function lan(array $o): void
{
    $id = innlogget();
    $db = database($o);
    $nokkel = $id === '' ? null : brukerensNokkel($db, $id, $o);
    if ($nokkel === null) {
        svar(401, ['feil' => 'logg-inn']);
    }
    [$kode, $g] = google($o['google_nokkel'], [
        'grant_type' => 'refresh_token', 'refresh_token' => $nokkel,
        'client_id' => $o['google_id'], 'client_secret' => $o['google_hemmelig'],
    ]);
    if ($kode === 400 && ($g['error'] ?? '') === 'invalid_grant') { // trukket tilbake eller utløpt
        glem($db, $id);
        svar(401, ['feil' => 'logg-inn']);
    }
    if ($kode !== 200 || ($g['access_token'] ?? '') === '') {
        error_log('Maskevenn: Google ga ingen nøkkel, ' . $kode . ' ' . ($g['error'] ?? ''));
        svar(502, ['feil' => 'google']);
    }
    $ny = ($g['refresh_token'] ?? '') ?: $nokkel;
    $db->prepare('UPDATE maskevenn_innlogging SET nokkel = ?, brukt = ? WHERE id = ?')->execute([las($ny, $id, $o), time(), $id]);
    kapsel(INNLOGGET, $_COOKIE[INNLOGGET], ET_AR, 'Strict');
    svar(200, ['nokkel' => $g['access_token'], 'sekunder' => (int) ($g['expires_in'] ?? 0)]);
}

function kobleFra(array $o): void
{
    $id = innlogget();
    if ($id !== '') {
        $db = database($o);
        $nokkel = brukerensNokkel($db, $id, $o);
        if ($nokkel !== null) {
            [$kode] = google($o['google_trekk'], ['token' => $nokkel]);
            // 400 betyr at nøkkelen allerede er ugyldig. Ellers beholdes den, så det kan prøves igjen.
            if ($kode !== 200 && $kode !== 400) {
                svar(502, ['feil' => 'google']);
            }
        }
        glem($db, $id);
    }
    svar(200, ['ok' => true]);
}

if (PHP_SAPI === 'cli') {
    return; // testene laster funksjonene
}
header('Cache-Control: no-store');
header('X-Content-Type-Options: nosniff');
header('Referrer-Policy: no-referrer');
$o = lesOppsett();
try {
    if ($_SERVER['REQUEST_METHOD'] === 'GET') {
        if ($o === null) {
            tilbake('feil');
        }
        if (isset($_GET['start'])) {
            start($o);
        }
        ferdig($o);
    }
    // Egen overskrift kan ikke sendes fra andre nettsteder, så bare appen selv kan bruke denne siden.
    if ($_SERVER['REQUEST_METHOD'] !== 'POST' || ($_SERVER['HTTP_X_MASKEVENN'] ?? '') !== '1') {
        svar(403, ['feil' => 'bare-appen']);
    }
    $hva = (string) file_get_contents('php://input', false, null, 0, 20);
    if ($o === null) {
        svar($hva === 'status' ? 200 : 503, ['klar' => false, 'feil' => 'oppsett']);
    }
    switch ($hva) {
        case 'status':
            database($o);
            svar(200, ['klar' => true]);
        case 'nokkel':
            lan($o);
        case 'koble-fra':
            kobleFra($o);
        default:
            svar(400, ['feil' => 'ukjent']);
    }
} catch (Throwable $e) {
    // Meldingen kan inneholde brukernavn og vert, så den går bare i serverens egen logg.
    error_log('Maskevenn: ' . get_class($e) . ' ' . $e->getMessage());
    if ($_SERVER['REQUEST_METHOD'] === 'GET') {
        tilbake('feil');
    }
    svar(503, ['klar' => false, 'feil' => $e instanceof PDOException ? 'database' : 'server']);
}
