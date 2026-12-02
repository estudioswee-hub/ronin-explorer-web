// Desenho e legenda do controle remoto DJI do Ronin 1.
// Canais identificados lendo o Ronin enquanto cada peça era mexida (01/12/2026):
// chaves = canais 6 e 5 (-700/0/700), stick direito = canais 0/1, stick esquerdo = canais 2/3.

export const REMOTE_LEGEND = [
  ["Chave FUNCTION (esquerda, 3 posições)",
    "Escolhe a velocidade do SmoothTrack (a rapidez com que o gimbal acompanha o seu movimento): lenta, normal ou rápida. A velocidade de cada posição se ajusta na aba Controle ('Chave Function'). Com o controle ligado, ela manda mais que o app.", 6],
  ["Chave MODE (direita, 3 posições)",
    "O Ronin recebe a posição dela, mas a função é fixa no firmware do Ronin 1: o app oficial não tem nenhum ajuste para esta chave.", 5],
  ["Stick esquerdo",
    "Comanda o ROLL (inclinação lateral), em um dos eixos do stick. Só funciona com 'Roll controlável pelo controle remoto' ligado (aba Funções e perfis).", 2],
  ["Stick direito",
    "Esquerda/direita = PAN (girar). Cima/baixo = TILT (inclinar). Sensibilidade (zona morta, velocidade máxima, smoothing) na aba Controle, linhas 'Remoto'.", 0],
  ["Chavinha do meio", "Na leitura, o Ronin não recebeu nada dela: não tem função no Ronin 1.", null],
  ["POWER e luzes", "Liga e desliga o controle. As 4 luzes mostram a bateria do controle.", null],
  ["Rodinha do topo", "Na leitura, o Ronin não recebeu nada dela: não tem função no Ronin 1.", null],
];

export const REMOTE_POSITIONS = {
  1: { cima: -700, meio: 0, baixo: 700 },
  2: { cima: -700, meio: 0, baixo: 700 },
};

export function remoteSvg() {
  const dark = "#2b2b2b", metal = "#c9c9c9";
  const badge = (x, y, n) => `<circle cx="${x}" cy="${y}" r="11" fill="#f2a900"/><text x="${x}" y="${y + 4}" text-anchor="middle" font-size="12" font-weight="700" fill="#1a1200">${n}</text>`;
  let s = `<svg viewBox="0 0 430 540" role="img" aria-label="Desenho do controle remoto com as peças numeradas" font-family="system-ui, sans-serif">`;
  s += `<rect x="207" y="10" width="12" height="85" fill="${dark}"/>`;
  s += `<rect x="120" y="80" width="190" height="20" fill="none" stroke="${metal}" stroke-width="4"/>`;
  s += `<rect x="25" y="95" width="380" height="425" rx="18" fill="${dark}"/>`;
  s += `<text x="215" y="146" text-anchor="middle" fill="#777" font-size="22" font-weight="700" font-style="italic">dji</text>`;
  s += `<rect x="150" y="86" width="40" height="12" fill="${metal}" stroke="#888"/>` + badge(140, 70, 7);
  for (const [x, label, n] of [[60, "FUNCTION", 1], [370, "MODE", 2]]) {
    s += `<circle cx="${x}" cy="129" r="14" fill="#555" stroke="${metal}" stroke-width="2"/>`;
    s += `<line x1="${x}" y1="129" x2="${x}" y2="106" stroke="${metal}" stroke-width="5" stroke-linecap="round"/>`;
    s += `<text x="${x + (n === 1 ? 45 : -40)}" y="124" text-anchor="middle" fill="#fff" font-size="10" font-weight="700">${label}</text>`;
    s += badge(x, 165, n);
  }
  for (const [x, n] of [[120, 3], [310, 4]]) {
    s += `<ellipse cx="${x}" cy="265" rx="75" ry="75" fill="#1a1a1a" stroke="#444" stroke-width="3"/>`;
    s += `<line x1="${x}" y1="200" x2="${x}" y2="330" stroke="#444"/><line x1="${x - 65}" y1="265" x2="${x + 65}" y2="265" stroke="#444"/>`;
    s += `<circle cx="${x}" cy="265" r="14" fill="${metal}" stroke="#888"/>` + badge(x + 55, 205, n);
  }
  s += `<circle cx="215" cy="359" r="14" fill="#555" stroke="${metal}" stroke-width="2"/><line x1="215" y1="359" x2="215" y2="338" stroke="${metal}" stroke-width="5" stroke-linecap="round"/>` + badge(250, 359, 5);
  s += `<rect x="70" y="420" width="80" height="45" rx="4" fill="#1a1a1a" stroke="#555" stroke-width="2"/><rect x="110" y="425" width="35" height="35" fill="#333"/>`;
  s += `<circle cx="183" cy="440" r="8" fill="#3ddc4a"/><text x="183" y="474" text-anchor="middle" fill="#aaa" font-size="9">POWER</text>`;
  for (let k = 0; k < 4; k++) s += `<circle cx="${231 + k * 22}" cy="441" r="6" fill="${k < 3 ? "#3ddc4a" : "#555"}"/>`;
  s += `<text x="290" y="476" text-anchor="middle" fill="#fff" font-size="15">RONIN</text>` + badge(110, 495, 6);
  return s + `</svg>`;
}
