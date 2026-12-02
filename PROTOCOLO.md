# Protocolo do DJI Ronin 1 (fonte: app DJI Ronin Assistant 1.2.0)

Extraído do app Android oficial (pacote `com.dji.gimbal`, versão 1.2.0 build 8, SHA-256
`53e18eda8aa58fe4dabc90ea11d3c6d38b5d7a7a419f0e7b7ad2f1d714d769a7`).
A codificação foi conferida byte a byte com o próprio código Java do app.

## Bluetooth LE
| Item | UUID (prefixo) | Uso |
|---|---|---|
| Serviço | `000055f1` | serviço do Ronin |
| Notificação | `000033f1` | Ronin → computador |
| Escrita | `000033f0` | computador → Ronin, sem confirmação, blocos de 20 bytes |

O Ronin anuncia um UUID de 128 bits: `55` + nome (10 bytes) + checksum da conta (4 bytes) +
tipo (`01` = Ronin, `11` = Ronin-M, `12` = Ronin-MX).

**Senha:** o app lê o nome e a senha do aparelho e compara no celular. O Ronin não exige
login para responder aos comandos.

## Quadro
`55 AA 55 AA` + cabeçalho de 26 bytes + corpo + `00 00` + CRC16.
- Comprimento (2 bytes): do 1º byte do cabeçalho até o fim do CRC.
- CRC16: tabela padrão (polinômio 0x8408), semente **25** no Ronin 1, 21 no Ronin-M, 32 no Ronin-MX.
- Id do comando nos bytes 5–6 do cabeçalho. Sequência nos bytes 3–4.
- Respostas: byte 26 = resultado; depois pares `[índice u16][valor]`.

## Comandos
| Id | Resposta | Função | Nesta versão |
|---|---|---|---|
| 41474 | 41475 | ler parâmetros (lista de índices) | usado |
| 704 | 705 | versões de firmware e código do aparelho | usado |
| 41476 | 41477 | gravar parâmetros | bloqueado |
| 41478 | 41479 | restaurar todos os padrões | bloqueado |
| — | 41481 | envio automático periódico (configurado por gravação) | só recebe |
| 658 | 659 | exportar memória (backup) | a avaliar |

## Funções do app que são gravações de um parâmetro
| Botão no app | Parâmetro (índice) | Valor gravado | Como acompanhar |
|---|---|---|---|
| **Auto Tune Stability** | `adaptation_0` (33) | 1 | 1 = em andamento, 101 = concluído |
| **Calibrate System** (IMU) | `imu_self_cali_status_0` (99) | 101 | 1–100 = progresso, 101 = ok, 102 = falhou |
| **Calibrate Center** (pan) | `adaptation_0` (33) | 6 | precisa reiniciar o Ronin |
| **Balance Test** | `imu_balance_check_flag_0` (128) | 1 | `imu_pitch/roll_balance_state_0`: 0 Excelente, 1 Bom, 2 Ruim |
| **Motor Kill** | `yaw_90_bias_0` (97) | 1 / 0 | o app só calibra o sistema se este valor ≠ 0 |
| "Assistente conectado" (a cada 1 s) | `assistant_connected_0` (92) | 1 | — |

Parâmetros de motor por eixo: `axis_stiffness`, `strength`, `outfilter`, `anticipatory_para`,
`axis_trim`. Leituras ao vivo: `system_motor_atti` (ângulo), `system_motor_output`
(esforço, −5000 a 5000), `system_temp_0`, `system_voltage_0`.
A tabela completa com faixas e padrões está em `ronin1_params.py`.

## Calibração no app oficial (lido no APK descompilado em 01/12/2026)
- **Calibrate System** (`MoreCalibrateSystemObserver`): ao tocar, o app confere só uma coisa:
  `yaw_90_bias_0` ≠ 0 (motores ligados, "Motor Kill" desligado). Se for 0, mostra
  "Please turn off Motor kill first". Senão grava `imu_self_cali_status_0` = 101 (comando 41476,
  corpo `[índice u16][valor no tamanho do parâmetro]`). Depois só lê o mesmo parâmetro:
  1–100 = barra de progresso, 101 = terminou, 102 = falhou. **Não existe cancelar nem tempo limite.**
- **Calibrate Center** (`MoreCalibrateCenterObserver`): pede para pôr o pan no centro com o
  controle, grava `adaptation_0` = 6 e pede para reiniciar o Ronin. Nenhuma verificação.
- **Motor Kill** (`MoreMotorKillObserver`): `yaw_90_bias_0` = 1 → motores ligados; 0 → desligados.
  O app só deixa desligar os motores se `adaptation_0` ≠ 1 (Auto Tune parado) e
  `imu_self_cali_status_0` for 0 ou ≥ 101 (sem calibração em andamento).
- **Assistente conectado** (`PingRequestCmd`): é uma gravação (41476) de `assistant_connected_0` = 1.
- Leitura (`RequestCmd`): o app não limita a quantidade, mas o Ronin 1 (firmware 0.0.0.8)
  responde no máximo 25 parâmetros por pedido.
- **Auto Tune Stability** (`MotorObserver`): grava `adaptation_0` = 1; o Ronin responde 1 enquanto
  ajusta e 101 ao terminar; o app então relê a rigidez (`axis_stiffness` etc.).
- **Limites do pan** (`EndpointObserver`, índices 14 e 15, 0–179°): a ajuda do app diz que com os
  dois em 0 o pan gira 360°. Este Ronin veio com 90/90.
