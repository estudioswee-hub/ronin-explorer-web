# Ronin Explorer (web)

Ferramenta para o gimbal **DJI Ronin 1** por Bluetooth, direto no navegador. É a versão web do
Ronin Explorer para Windows: não precisa instalar nada nem levar computador para o set.

**Abrir:** https://estudioswee-hub.github.io/ronin-explorer-web/

## Onde funciona

| Aparelho | Navegador |
|---|---|
| Android | Chrome (recomendado). Use "Adicionar à tela inicial" para abrir como app, até sem internet. |
| Windows / Mac / Linux | Chrome ou Edge |
| iPhone / iPad | O Safari não tem Bluetooth para sites. Use o app gratuito **Bluefy** e abra o mesmo endereço. |

## Uso

1. Feche o app da DJI no celular (o Ronin aceita uma conexão por vez).
2. Ligue o Ronin, toque em **Conectar** e escolha o Ronin na lista.
3. O app lê os 135 parâmetros e atualiza as leituras ao vivo cerca de duas vezes por segundo.

Abas: **Ao vivo** (ângulos, esforço, temperatura, bateria, diagnóstico), **Calibração** (Auto Tune
Stability, Calibrar o sistema, pan 360°), **Controle** (sensibilidade do controle remoto e da alça),
**Funções e perfis** (SmoothTrack, modo silencioso etc., Motor Kill, perfis), **Controle remoto**
(desenho com legenda e valores ao vivo), **Parâmetros** (tabela completa e backup) e **Registro**.

## Segurança

- O app só consegue montar gravações da lista permitida em `js/protocol.js` (`ALLOWED_WRITES`),
  dentro da faixa de cada parâmetro. Restaurar padrões e qualquer outro comando de gravação ficam bloqueados.
- Toda gravação mostra antes → depois e pede confirmação.
- Antes de cada gravação o app guarda um backup no navegador (aba Registro, para baixar).
- Auto Tune e Calibração só começam com motores ligados, nenhuma rotina em andamento, esforço abaixo
  de 30%, temperatura abaixo de 55 °C, bateria acima de 25% e gimbal parado.
- O Ronin não tem comando para cancelar uma rotina: em emergência, desligue-o no botão de energia.

O protocolo foi reconstruído do app oficial DJI Ronin Assistant 1.2.0 (veja `PROTOCOLO.md`).
Projeto não oficial, sem vínculo com a DJI.

## Desenvolvimento

Site estático, sem build. Para testar localmente: `python3 -m http.server` e abra
`http://localhost:8000` no Chrome. Testes do protocolo: `npm test` (Node 20+).
