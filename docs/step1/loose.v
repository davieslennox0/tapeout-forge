module rule_new(input [7:0] amount, input [7:0] limit, input approved, input frozen, output allow);
  wire over = amount[7:1] > limit[7:1];
  assign allow = ~(over | ~approved | frozen);
endmodule
