module rule_old(input [7:0] amount, input [7:0] limit, input approved, input frozen, output allow);
  assign allow = ~((amount > limit) | ~approved | frozen);
endmodule
