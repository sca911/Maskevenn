<?php
// Kjøres med: php test/konto.test.php
// Går gjennom hele innloggingen mot en liten utgave av Google. Bruker SQLite, eller databasen i TEST_DSN, TEST_BRUKER og TEST_PASSORD.
declare(strict_types=1);

if (PHP_SAPI === 'cli-server') { // dette er den lille utgaven av Google
    $logg = getenv('GOOGLE_LOGG');
    file_put_contents($logg, json_encode([strtok($_SERVER['REQUEST_URI'], '?'), $_POST]) . "\n", FILE_APPEND);
    $si = function (int $kode, array $data): void { http_response_code($kode); header('Content-Type: application/json'); echo json_encode($data); };
    $p = $_POST + ['code' => '', 'refresh_token' => '', 'token' => ''];
    if (($p['code'] . $p['refresh_token'] . $p['token']) === '') { $si(400, ['error' => 'invalid_request']); return; }
    if (str_contains(implode(' ', $p), 'evig-nede')) { $si(503, []); return; }
    if (str_contains($p['refresh_token'], 'trukket')) { $si(400, ['error' => 'invalid_grant']); return; }
    if ($p['refresh_token'] !== '') { $si(200, ['access_token' => 'lånt av ' . $p['refresh_token'], 'expires_in' => 3599]); return; }
    if ($p['token'] !== '') { $si(200, []); return; }
    $si(200, ['access_token' => 'x', 'refresh_token' => 'evig-' . $p['code'], 'scope' => $p['code'] === 'uten' ? 'openid' : 'https://www.googleapis.com/auth/drive.appdata']);
    return;
}

$feil = 0;
function lik($fikk, $ventet, string $hva): void
{
    global $feil;
    if ($fikk !== $ventet) {
        $feil++;
        echo "FEIL $hva: fikk " . var_export($fikk, true) . ', ventet ' . var_export($ventet, true) . "\n";
    }
}
function ledigPort(): int
{
    $s = stream_socket_server('tcp://127.0.0.1:0');
    $p = (int) substr(strrchr(stream_socket_get_name($s, false), ':'), 1);
    fclose($s);
    return $p;
}
$mappe = sys_get_temp_dir() . '/maskevenn-konto-' . bin2hex(random_bytes(4));
mkdir($mappe);
[$app, $google] = [ledigPort(), ledigPort()];
$oppsett = [
    'google_id' => 'min-id', 'google_hemmelig' => 'min-hemmelighet', 'adresse' => "http://127.0.0.1:$app/",
    'dsn' => getenv('TEST_DSN') ?: "sqlite:$mappe/db", 'db_bruker' => getenv('TEST_BRUKER') ?: 'x', 'db_passord' => getenv('TEST_PASSORD') ?: '',
    'google_inn' => "http://127.0.0.1:$google/inn", 'google_nokkel' => "http://127.0.0.1:$google/nokkel", 'google_trekk' => "http://127.0.0.1:$google/trekk",
];
$skriv = fn (array $o) => file_put_contents("$mappe/oppsett.php", '<?php return ' . var_export($o, true) . ';');
$skriv($oppsett);
$ut = [1 => ['file', "$mappe/logg", 'a'], 2 => ['file', "$mappe/logg", 'a']];
$miljo = getenv() + ['MASKEVENN_OPPSETT' => "$mappe/oppsett.php", 'GOOGLE_LOGG' => "$mappe/google"];
$servere = [
    proc_open([PHP_BINARY, '-d', 'opcache.enable=0', '-S', "127.0.0.1:$app", '-t', __DIR__ . '/../app'], $ut, $r1, null, $miljo),
    proc_open([PHP_BINARY, '-S', "127.0.0.1:$google", __FILE__], $ut, $r2, null, $miljo),
];
register_shutdown_function(function () use ($servere, $mappe) {
    foreach ($servere as $s) {
        proc_terminate($s);
    }
    array_map('unlink', glob("$mappe/*"));
    rmdir($mappe);
});
foreach ([$app, $google] as $port) {
    for ($i = 0; $i < 50 && !@fsockopen('127.0.0.1', $port); $i++) {
        usleep(100000);
    }
}

$krukke = [];
// Gir [kode, hvor man sendes, svaret]. Kapslene legges i $krukke, som i en nettleser.
function be(string $sti, ?string $hva = null, array $topp = ['X-Maskevenn: 1']): array
{
    global $app, $krukke, $kapsler;
    $c = curl_init("http://127.0.0.1:$app/$sti");
    $til = '';
    $kapsler = [];
    curl_setopt_array($c, [
        CURLOPT_RETURNTRANSFER => true, CURLOPT_PROXY => '', CURLOPT_HTTPHEADER => $topp,
        CURLOPT_COOKIE => implode('; ', array_map(fn ($k, $v) => "$k=$v", array_keys($krukke), $krukke)),
        CURLOPT_HEADERFUNCTION => function ($c, $l) use (&$til, &$kapsler) {
            if (stripos($l, 'location:') === 0) {
                $til = trim(substr($l, 9));
            }
            if (preg_match('/^set-cookie: *([^=]+)=([^;]*)/i', $l, $m)) {
                $kapsler[$m[1]] = $l;
            }
            return strlen($l);
        },
    ] + ($hva === null ? [] : [CURLOPT_POSTFIELDS => $hva]));
    $svar = (string) curl_exec($c);
    foreach ($kapsler as $navn => $l) {
        preg_match('/=([^;]*)/', $l, $m);
        if ($m[1] === '' || $m[1] === 'deleted') {
            unset($krukke[$navn]);
        } else {
            $krukke[$navn] = $m[1];
        }
    }
    return [curl_getinfo($c, CURLINFO_RESPONSE_CODE), $til, json_decode($svar, true)];
}
function loggInn(string $kode): string
{
    parse_str((string) parse_url(be('konto.php?start')[1], PHP_URL_QUERY), $q);
    return be('konto.php?' . http_build_query(['state' => $q['state'], 'code' => $kode]))[1];
}
$rader = function () use ($oppsett): array {
    $db = new PDO($oppsett['dsn'], $oppsett['db_bruker'], $oppsett['db_passord']);
    return $db->query('SELECT * FROM maskevenn_innlogging')->fetchAll(PDO::FETCH_ASSOC);
};
$sagtTilGoogle = fn (): array => json_decode((string) array_slice(file("$mappe/google"), -1)[0], true);

lik(be('konto.php', 'status')[2], ['klar' => true], 'klar');
lik(be('konto.php', 'status', [])[0], 403, 'andre nettsteder slipper ikke til');
lik(be('konto.php', 'nokkel')[0], 401, 'uten innlogging');
if ($rader()) {
    exit("Databasen er ikke tom. Bruk en egen til testen.\n");
}

[$kode, $til] = be('konto.php?start');
parse_str((string) parse_url($til, PHP_URL_QUERY), $q);
lik([$q['scope'], $q['access_type'], $q['redirect_uri'], $q['client_id']], ['https://www.googleapis.com/auth/drive.appdata', 'offline', $oppsett['adresse'] . 'konto.php', 'min-id'], 'spør bare om appens egen mappe');
lik(str_contains($til, 'min-hemmelighet'), false, 'hemmeligheten vises ikke');
lik(be('konto.php?state=feil&code=abc')[1], './?disk=feil', 'galt kjennetegn');
lik(be("konto.php?state={$q['state']}&code=abc")[1], './?disk=feil', 'kjennetegnet gjelder bare én gang');
lik($rader(), [], 'ingenting lagret ennå');

lik(loggInn('uten'), './?disk=avbrutt', 'uten tilgang til mappen');
parse_str((string) parse_url(be('konto.php?start')[1], PHP_URL_QUERY), $q);
lik(be("konto.php?state={$q['state']}&error=access_denied")[1], './?disk=avbrutt', 'avbrutt hos Google');

lik(loggInn('anna'), './?disk=ok', 'innlogging');
$bevis = $sagtTilGoogle()[1]['code_verifier'];
lik(strlen($bevis) > 40, true, 'bevis sendt med');
$kapsel = $kapsler['__Host-maskevenn'];
foreach (['HttpOnly', 'secure', 'SameSite=Strict', 'path=/'] as $krav) {
    lik(stripos($kapsel, $krav) !== false, true, "kapselen har $krav");
}
$rad = $rader()[0];
lik(count($rader()), 1, 'én innlogging');
lik(str_contains(implode($rad) . base64_decode($rad['nokkel']), 'evig-anna'), false, 'nøkkelen er kryptert');
lik(str_contains(implode($rad), $krukke['__Host-maskevenn']), false, 'koden på telefonen står ikke i databasen');
lik(be('konto.php', 'nokkel')[2], ['nokkel' => 'lånt av evig-anna', 'sekunder' => 3599], 'lånt nøkkel');
lik(be('konto.php', 'nokkel')[0], 200, 'en gang til');

// Noen som bytter om på radene, skal ikke få en annens nøkkel.
$db = new PDO($oppsett['dsn'], $oppsett['db_bruker'], $oppsett['db_passord']);
$min = $krukke;
$krukke = [];
loggInn('berit');
$annen = $krukke;
lik(count($rader()), 2, 'to telefoner');
$idBerit = hash('sha256', $annen['__Host-maskevenn']);
$holdt = $db->query("SELECT nokkel FROM maskevenn_innlogging WHERE id = '$idBerit'")->fetchColumn();
$db->prepare('UPDATE maskevenn_innlogging SET nokkel = ? WHERE id = ?')->execute([$rad['nokkel'], $idBerit]);
lik(be('konto.php', 'nokkel')[0], 401, 'flyttet nøkkel virker ikke');
$db->prepare('UPDATE maskevenn_innlogging SET nokkel = ? WHERE id = ?')->execute([$holdt, $idBerit]);
lik(be('konto.php', 'nokkel')[0], 200, 'riktig nøkkel virker');

$krukke = $min;
loggInn('nede');
lik(be('konto.php', 'nokkel')[0], 502, 'Google er nede');
lik(count($rader()), 2, 'innloggingen beholdes når Google er nede, og den gamle på samme telefon er borte');
lik(be('konto.php', 'koble-fra')[0], 502, 'får ikke trukket tilbake');
lik(count($rader()), 2, 'nøkkelen beholdes til den er trukket tilbake');

loggInn('trukket');
lik([be('konto.php', 'nokkel')[0], isset($krukke['__Host-maskevenn'])], [401, false], 'trukket tilbake hos Google');
lik(count($rader()), 1, 'ubrukelig nøkkel er slettet');

$krukke = $annen;
lik(be('konto.php', 'koble-fra')[0], 200, 'koble fra');
lik($sagtTilGoogle(), ['/trekk', ['token' => 'evig-berit']], 'trukket tilbake hos Google');
lik($rader(), [], 'slettet hos oss');

$skriv(['db_passord' => 'feil', 'dsn' => 'mysql:host=127.0.0.1;port=1;dbname=x'] + $oppsett);
lik(be('konto.php', 'status')[2], ['klar' => false, 'feil' => 'database'], 'databasen svarer ikke');
lik(be('konto.php?start')[0], 303, 'start trenger ikke databasen');
$skriv(['google_id' => ''] + $oppsett);
lik(be('konto.php', 'status')[2], ['klar' => false, 'feil' => 'oppsett'], 'mangler i oppsettet');
echo $feil ? "$feil feil\n" . implode(preg_grep("/Maskevenn:|PHP (Warning|Fatal|Deprecated)/", file("$mappe/logg"))) : "konto.php: alle tester bestått\n";
exit($feil ? 1 : 0);
