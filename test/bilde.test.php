<?php
// Kjøres med: php test/bilde.test.php
require __DIR__ . '/../app/bilde.php';
$feil = 0;
function lik($fikk, $ventet, string $hva): void
{
    global $feil;
    if ($fikk !== $ventet) {
        $feil++;
        echo "FEIL $hva: fikk " . var_export($fikk, true) . "\n";
    }
}
foreach (['127.0.0.1', '10.0.0.4', '172.16.3.1', '192.168.1.1', '169.254.169.254', '100.64.0.1', '0.0.0.0', '224.0.0.1', '255.255.255.255', '198.18.0.1', '::1'] as $ip) {
    lik(apenIp($ip), false, "stenge $ip");
}
lik(apenIp('93.184.216.34'), true, 'åpen adresse');
$s = 'https://a.no/oppskrift/votter?x=1';
lik(full('//b.no/x.jpg', $s), 'https://b.no/x.jpg', 'uten skjema');
lik(full('/x.jpg', $s), 'https://a.no/x.jpg', 'fra roten');
lik(full('x.jpg', $s), 'https://a.no/oppskrift/x.jpg', 'ved siden av');
lik(full('https://c.no/y.png', $s), 'https://c.no/y.png', 'full lenke');
lik(delebilde('<meta property="og:image" content="/a.jpg?b=1&amp;c=2">'), '/a.jpg?b=1&c=2', 'og:image');
lik(delebilde("<META content='x > y.jpg' name='twitter:image'/>"), 'x > y.jpg', 'omvendt rekkefølge');
lik(delebilde('<link rel="image_src" href="z.jpg"><meta property=og:image content=q.jpg>'), 'q.jpg', 'og foran link');
lik(delebilde('<p>ingen</p>'), '', 'uten bilde');
lik(bildetype('<svg xmlns="http://www.w3.org/2000/svg"></svg>'), '', 'svg er ikke et bilde her');
lik(bildetype(file_get_contents(__DIR__ . '/../app/ikon-salvie-180.png')), 'image/png', 'png');
echo $feil ? "$feil feil\n" : "bilde.php: alle tester bestått\n";
exit($feil ? 1 : 0);
