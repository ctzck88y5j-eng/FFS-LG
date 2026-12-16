# Roadmap

## Fase 1 — Base, faturação, stocks e CRM ✅
Ver README.

## Fase 2 — Compras e fornecedores ✅
Fornecedores, ECF/VGR/VFT/VNC, receção parcial, custo médio, conta corrente, pagamentos, sugestão de encomenda.
- Falta: artigos por fornecedor no ecrã (a tabela existe), importação de faturas de fornecedor (e-fatura/PDF)

## Fase 3 — Logística ✅ (parcial)
GT/GR/GA/GD assinadas com ATCUD/QR, código AT registado à mão, quadro de entregas, SAF-T MovementOfGoods.
- Falta: comunicação automática à AT por webservice (exige certificado e credenciais do subutilizador)
- Lotes e validades, localizações no armazém
- Rotas de entrega a partir do dia/ordem de visita dos clientes
- Inventários por contagem e comunicação do inventário à AT (janeiro)

## Fase 4 — Tesouraria ✅ (parcial)
Contas, movimentos automáticos e manuais, transferências, extratos CSV com conciliação, previsão.
- Falta: referências MB/MB Way, avisos de vencimento por email, formatos de extrato específicos de cada banco

## Ferramentas de simulação e correção ✅
Empresa de testes, simulador salarial, pré-visualização de documentos (vendas, compras, guias) e
verificação com assistentes de correção (vendas, compras, stocks, logística, RH).
- Falta: correção de documentos de compra, regularização de IVA, assistentes para RH (reprocessar recibo)

## Fase 5 — Contabilidade (SNC)
- Plano de contas SNC, diários, lançamentos, integração automática de vendas/compras/tesouraria
- Balancetes, extratos, demonstrações financeiras, apuramento de IVA e declaração periódica
- SAF-T (PT) de contabilidade (TaxAccountingBasis "C")

## Fase 6 — Recursos humanos ✅ (parcial)
Colaboradores, férias e faltas, processamento salarial, recibos PDF, transferências, resumo SS/IRS.
- As tabelas de retenção de IRS são importadas pelo utilizador (publicadas anualmente em despacho)
- Simplificações: sem horas extra/trabalho noturno parametrizados (usar "outros abonos"), sem penhoras,
  sem cálculo de proporcionais de admissão/saída nos subsídios, faltas injustificadas descontadas a 30 dias
- Falta: ficheiro DMR no formato da SS Direta, SEPA XML, mapas de horário, contratos

## Transversal
- Envio de documentos por email, portal do cliente
- Faturação eletrónica (CIUS-PT / PEPPOL) para entidades públicas
- POS/caixa (integração com o *Tomate POS*), app móvel para vendedores (agenda e encomendas offline)
- Comissões de vendedores, campanhas/ações de parceiros, propostas de valor
- Permissões finas por módulo, dois fatores de autenticação
