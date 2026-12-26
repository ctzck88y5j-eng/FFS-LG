-- as quebras deixam de ser imputadas a outros devedores (278): vão todas a perdas em inventários (684)
update stock_movements set charge_responsible = false where charge_responsible;
