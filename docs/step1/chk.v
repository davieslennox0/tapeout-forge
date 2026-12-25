module chk(input [7:0] amount, input [7:0] limit, input approved, input frozen, output looser);
  wire a_old, a_new;
  rule_old u_old(.amount(amount), .limit(limit), .approved(approved), .frozen(frozen), .allow(a_old));
  rule_new u_new(.amount(amount), .limit(limit), .approved(approved), .frozen(frozen), .allow(a_new));
  assign looser = a_new & ~a_old;
endmodule
