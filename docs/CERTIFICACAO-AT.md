# Requisitos fiscais (Portugal) e certificação AT

## Implementado

| Requisito | Onde |
|---|---|
| Assinatura RSA-SHA1 (1024 bits) de cada documento: `Data;DataHoraSistema;Número;TotalComIVA;HashAnterior`, encadeada por série | `sales/fiscal/signature.ts`, `documents.service.ts` |
| Impressão de 4 carateres do hash (posições 1, 11, 21, 31) + "Processado por programa certificado n.º X/AT" | `pdf.service.ts` |
| Numeração sequencial por tipo e série, sem falhas; data não anterior ao último documento da série; data não futura | `documents.service.ts` (série bloqueada com `FOR UPDATE`) |
| ATCUD (`códigoValidação-número`) e séries com código de validação AT; séries imutáveis depois de usadas | `fiscal/atcud.ts`, `series.ts` |
| Código QR conforme especificações técnicas (campos A–S, por espaço fiscal) | `fiscal/qrcode.ts` |
| Documentos imutáveis; anulação com motivo, mantida no SAF-T com estado `A` | `documents.service.ts` |
| NIF do cliente não alterável com documentos emitidos; consumidor final 999999990 | `customers.ts` |
| Motivos de isenção obrigatórios para linhas a 0% (tabela M01–M99) | `exemption-reasons.ts` |
| Notas de crédito/débito com referência ao documento de origem e motivo | `documents.service.ts`, SAF-T `References` |
| Fatura simplificada limitada a 1 000 € | `document-types.ts` |
| SAF-T (PT) 1.04_01: Header, MasterFiles, SalesInvoices, WorkingDocuments, Payments, Windows-1252 | `saft.service.ts` |
| Registo de atividade (auditoria) | `audit.service.ts` |

## Em falta antes de pedir a certificação

1. **Validação do SAF-T** com o validador da AT (e-Fatura) e com o XSD oficial — testar todos os tipos.
2. **Chave definitiva**: gerar o par de chaves de produção, entregar a chave pública à AT, guardar a privada fora do repositório; `FISCAL_STRICT=true`.
3. **Comunicação de séries por webservice** (hoje o código de validação é introduzido à mão).
4. **Documentos de transporte** se o software os emitir (fase 3), com comunicação à AT.
5. **Segunda via / reimpressões**: registar o número de impressões e identificar "2.ª via".
6. **Exportação do SAF-T completo** com filtro por período e por documento, e prova de integridade da cadeia de hash.
7. **Cópias de segurança** e conservação por 10 anos; restrições de acesso à base de dados (o software não pode permitir alterar documentos fora da aplicação — considerar triggers que impeçam UPDATE/DELETE em `documents` e `document_lines`).
8. **Declaração Modelo 24** e processo de certificação (Portaria 363/2010, Despacho n.º 8632/2014), incluindo o teste de conformidade com a bateria de documentos pedida pela AT.

> Até à certificação, os documentos indicam "Processado por programa não certificado" e não devem ser usados
> por empresas obrigadas a software certificado.
