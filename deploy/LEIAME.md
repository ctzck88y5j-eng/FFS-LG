# To Mate — instalação num servidor próprio

Este pacote instala o programa num servidor Linux (por exemplo, um VPS da PTisp ou de outro alojamento)
e deixa-o **a atualizar-se sozinho** sempre que há uma evolução no programa.

## Como funcionam as atualizações

1. Cada evolução enviada para o GitHub faz o GitHub construir uma imagem nova do programa
   (`ghcr.io/ctzck88y5j-eng/ffs-lg:producao`).
2. O servidor verifica de 10 em 10 minutos se há imagem nova.
3. Se houver: faz uma cópia de segurança da base de dados, atualiza o programa e aplica as
   alterações da base de dados. O programa fica parado menos de um minuto.
4. Em **Configuração** aparece a data da versão instalada, para confirmar que a atualização chegou.

## O que é preciso

- Um servidor com **Ubuntu 22.04/24.04 ou Debian 12**, 2–4 vCPU, 4–8 GB de RAM, 40–80 GB de disco.
- Um **domínio** (por exemplo, `erp.empresa.pt`) com um registo **A** a apontar para o IP do servidor.
- Portas **80** e **443** abertas para fora; e, para a AT, saída para `servicos.portaldasfinancas.gov.pt`
  nas portas 400, 401, 422, 700, 701 e 722 (alguns alojamentos têm de as abrir a pedido).
- Um **token do GitHub** só de leitura de pacotes, para o servidor poder descarregar o programa:
  GitHub › Settings › Developer settings › Personal access tokens › Tokens (classic) ›
  Generate new token › marcar só **read:packages** › sem data de expiração ou com uma longa.

## Instalar

1. Copie a pasta `deploy` para o servidor (por exemplo, com `scp -r deploy root@SERVIDOR:/root/`).
2. No servidor:

   ```
   cd /root/deploy
   sudo bash instalar.sh
   ```

3. Responda às perguntas: domínio, e-mail, utilizador do GitHub, token e NIF do produtor do software.
4. Abra `https://o-seu-dominio` e crie o administrador e a empresa.
5. Coloque a chave privada de assinatura em `/opt/tomate/chaves/private.pem` e reinicie:
   `cd /opt/tomate && docker compose restart app`.

O instalador pode correr-se outra vez (por exemplo, para mudar o domínio): mantém os dados e as palavras-passe.

## Comandos úteis (no servidor)

| Para…                              | Comando                                                          |
| ---------------------------------- | ---------------------------------------------------------------- |
| Atualizar já, sem esperar          | `sudo /opt/tomate/atualizar.sh`                                  |
| Ver o histórico de atualizações    | `cat /var/log/tomate-atualizacoes.log`                           |
| Fazer uma cópia de segurança agora | `sudo /opt/tomate/copia-seguranca.sh`                            |
| Repor uma cópia                    | `sudo /opt/tomate/repor-copia.sh copias/diarias/FICHEIRO.sql.gz` |
| Ver o registo do programa          | `cd /opt/tomate && docker compose logs --tail 200 app`           |
| Reiniciar                          | `cd /opt/tomate && docker compose restart`                       |

## Cópias de segurança

- Diárias às 02:30, guardadas 30 dias; a do dia 1 de cada mês é guardada 10 anos (prazo legal).
- Antes de cada atualização é feita uma cópia extra.
- Estão em `/opt/tomate/copias`. **Copie-as também para fora do servidor** (outro servidor,
  armazenamento na nuvem ou um disco), porque se o servidor se perder as cópias perdem-se com ele.

## Voltar a uma versão anterior

Em `/opt/tomate/.env`, troque `IMAGE=...:producao` pelo código da versão (o identificador do commit),
por exemplo `IMAGE=ghcr.io/ctzck88y5j-eng/ffs-lg:758dee5…`, e corra `sudo /opt/tomate/atualizar.sh`.
Enquanto estiver fixada, o servidor não recebe atualizações; para voltar ao normal, reponha `:producao`.
Se a versão nova tiver alterado a base de dados, reponha também a cópia feita antes da atualização.

## Ficheiros

| Ficheiro                                | Para quê                                                                        |
| --------------------------------------- | ------------------------------------------------------------------------------- |
| `instalar.sh`                           | Instalação e reconfiguração                                                     |
| `atualizar.sh`                          | Atualização automática (cron, de 10 em 10 minutos)                              |
| `copia-seguranca.sh` / `repor-copia.sh` | Cópias de segurança                                                             |
| `docker-compose.yml`                    | Programa, base de dados PostgreSQL 16 e HTTPS (Caddy)                           |
| `Caddyfile`                             | Certificado HTTPS automático                                                    |
| `/opt/tomate/.env`                      | Configuração e palavras-passe (gerado pelo instalador; guarde uma cópia segura) |
