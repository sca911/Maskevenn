<?php
// Henter et prosjektbilde fra en lenke. Lenken kan gå til et bilde eller til en side, og da brukes bildet siden
// selv oppgir for deling (og:image). Nettleseren får ikke lese bilder fra andre nettsteder uten denne omveien.
// Ingenting lagres her: bildet sendes rett til telefonen, som tar vare på det.
declare(strict_types=1);

const MAX_BILDE = 15000000;
const MAX_SIDE = 3000000;

function svar(int $kode, string $feil): void
{
    http_response_code($kode);
    header('Content-Type: application/json; charset=utf-8');
    echo json_encode(['app' => 'maskevenn', 'feil' => $feil]);
    exit;
}

// Bare åpne adresser på nettet, aldri maskiner på innsiden av webhotellet.
function apenIp(string $ip): bool
{
    if (!filter_var($ip, FILTER_VALIDATE_IP, FILTER_FLAG_IPV4 | FILTER_FLAG_NO_PRIV_RANGE | FILTER_FLAG_NO_RES_RANGE)) {
        return false;
    }
    $n = ip2long($ip);
    foreach ([['100.64.0.0', 10], ['192.0.0.0', 24], ['198.18.0.0', 15], ['224.0.0.0', 4]] as [$nett, $bit]) {
        if (($n >> (32 - $bit)) === (ip2long($nett) >> (32 - $bit))) {
            return false;
        }
    }
    return true;
}

function hent(string $url): array
{
    for ($hopp = 0; $hopp < 5; $hopp++) {
        $d = parse_url($url);
        $skjema = strtolower($d['scheme'] ?? '');
        $vert = $d['host'] ?? '';
        $port = $d['port'] ?? ($skjema === 'https' ? 443 : 80);
        if (!in_array($skjema, ['http', 'https'], true) || !in_array($port, [80, 443], true)
            || isset($d['user']) || !preg_match('/^[a-z0-9.-]+\.[a-z0-9-]*[a-z][a-z0-9-]*$/i', $vert)) {
            svar(400, 'lenke');
        }
        $ips = gethostbynamel($vert) ?: [];
        if (!$ips) {
            svar(502, 'svarer-ikke');
        }
        foreach ($ips as $ip) {
            if (!apenIp($ip)) {
                svar(400, 'lenke');
            }
        }
        $data = '';
        $til = '';
        $c = curl_init($url);
        curl_setopt_array($c, [
            CURLOPT_RESOLVE => ["$vert:$port:{$ips[0]}"], // samme adresse som ble sjekket over
            CURLOPT_IPRESOLVE => CURL_IPRESOLVE_V4,
            CURLOPT_PROXY => '',
            CURLOPT_PROTOCOLS => CURLPROTO_HTTP | CURLPROTO_HTTPS,
            CURLOPT_FOLLOWLOCATION => false,
            CURLOPT_CONNECTTIMEOUT => 6,
            CURLOPT_TIMEOUT => 15,
            CURLOPT_ENCODING => '',
            CURLOPT_USERAGENT => 'Mozilla/5.0 (compatible; Maskevenn)',
            CURLOPT_HTTPHEADER => ['Accept: text/html,image/jpeg,image/png,image/webp,image/*;q=0.8', 'Accept-Language: nb,no;q=0.9,en;q=0.7'],
            CURLOPT_HEADERFUNCTION => function ($c, $linje) use (&$til) {
                if (stripos($linje, 'location:') === 0) {
                    $til = trim(substr($linje, 9));
                }
                return strlen($linje);
            },
            CURLOPT_WRITEFUNCTION => function ($c, $del) use (&$data) {
                $data .= $del;
                return strlen($data) > MAX_BILDE ? 0 : strlen($del);
            },
        ]);
        $ok = curl_exec($c);
        $kode = (int) curl_getinfo($c, CURLINFO_RESPONSE_CODE);
        curl_close($c);
        if ($kode >= 300 && $kode < 400 && $til !== '') {
            $url = full($til, $url);
            continue;
        }
        if (strlen($data) > MAX_BILDE) {
            svar(413, 'stort');
        }
        if (!$ok || $kode !== 200 || $data === '') {
            svar(502, 'svarer-ikke');
        }
        return [$url, $data];
    }
    svar(502, 'svarer-ikke');
}

// Gjør en lenke fra en side om til full adresse.
function full(string $lenke, string $side): string
{
    $d = parse_url($side);
    $rot = $d['scheme'] . '://' . $d['host'] . (isset($d['port']) ? ':' . $d['port'] : '');
    if (preg_match('#^[a-z][a-z0-9+.-]*:#i', $lenke)) {
        return $lenke;
    }
    if (strncmp($lenke, '//', 2) === 0) {
        return $d['scheme'] . ':' . $lenke;
    }
    if (strncmp($lenke, '/', 1) === 0) {
        return $rot . $lenke;
    }
    return $rot . preg_replace('#[^/]*$#', '', $d['path'] ?? '/') . $lenke;
}

// Typen leses fra selve innholdet, ikke fra det nettstedet påstår.
function bildetype(string $data): string
{
    $info = @getimagesizefromstring($data);
    $type = $info['mime'] ?? '';
    if ($type === '' && substr($data, 4, 8) === 'ftypavif') {
        $type = 'image/avif';
    }
    return in_array($type, ['image/jpeg', 'image/png', 'image/webp', 'image/gif', 'image/avif'], true) ? $type : '';
}

function delebilde(string $html): string
{
    preg_match_all('/<(?:meta|link)\b(?:[^>"\']|"[^"]*"|\'[^\']*\')*>/i', $html, $merker);
    $funn = [];
    foreach ($merker[0] ?? [] as $m) {
        preg_match_all('/([a-z:-]+)\s*=\s*(?:"([^"]*)"|\'([^\']*)\'|([^\s"\'>]+))/i', $m, $a, PREG_SET_ORDER);
        $v = [];
        foreach ($a as $x) {
            $v[strtolower($x[1])] = html_entity_decode(trim(end($x)), ENT_QUOTES | ENT_HTML5, 'UTF-8');
        }
        $navn = strtolower($v['property'] ?? $v['name'] ?? $v['rel'] ?? '');
        $verdi = $v['content'] ?? $v['href'] ?? '';
        if ($verdi !== '' && !isset($funn[$navn])) {
            $funn[$navn] = $verdi;
        }
    }
    foreach (['og:image:secure_url', 'og:image', 'og:image:url', 'twitter:image', 'twitter:image:src', 'image_src'] as $navn) {
        if (isset($funn[$navn])) {
            return $funn[$navn];
        }
    }
    return '';
}

if (PHP_SAPI === 'cli') {
    return; // testene laster funksjonene
}
header('Cache-Control: no-store');
header('X-Content-Type-Options: nosniff');
// Egen overskrift kan ikke sendes fra andre nettsteder, så bare appen selv kan bruke denne siden.
if ($_SERVER['REQUEST_METHOD'] !== 'POST' || ($_SERVER['HTTP_X_MASKEVENN'] ?? '') !== '1') {
    svar(403, 'bare-appen');
}
if (!function_exists('curl_init')) {
    svar(501, 'mangler-curl');
}
$url = trim((string) file_get_contents('php://input', false, null, 0, 2100));
if ($url === '' || strlen($url) > 2000) {
    svar(400, 'lenke');
}
[$side, $data] = hent($url);
$type = bildetype($data);
if ($type === '') {
    $bilde = delebilde(substr($data, 0, MAX_SIDE));
    if ($bilde === '') {
        svar(404, 'ingen-bilder');
    }
    [, $data] = hent(full($bilde, $side));
    $type = bildetype($data);
    if ($type === '') {
        svar(404, 'ingen-bilder');
    }
}
header("Content-Type: $type");
header('Content-Length: ' . strlen($data));
echo $data;
