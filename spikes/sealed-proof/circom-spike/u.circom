pragma circom 2.1.0;
// Secret NAND netlist (wiring private) computes a PUBLIC truth table. nIn inputs, G gates, last gate = output.
template Sel(n, L) { signal input s[n]; signal input c[n][L]; signal output o[L]; signal m[n][L]; var t=0;
  for (var i=0;i<n;i++){ s[i]*(s[i]-1)===0; t+=s[i]; } t===1;
  for (var l=0;l<L;l++){ var a=0; for (var i=0;i<n;i++){ m[i][l]<==s[i]*c[i][l]; a+=m[i][l]; } o[l]<==a; } }
template Circuit(nIn, G) { var R=1<<nIn; var B=240; var L=(R+B-1)\B; var W0=2+nIn;
  signal input table[L]; signal input sa[G][W0+G]; signal input sb[G][W0+G]; signal input a[G][R]; signal input b[G][R];
  signal o[G][R]; signal col[W0+G][L]; component A[G]; component Bc[G];
  for (var w=0;w<W0;w++) for (var l=0;l<L;l++){ var v=0; for (var r=l*B;r<R&&r<(l+1)*B;r++){ var bit = w==0?0:(w==1?1:((r>>(w-2))&1)); v+=bit*(1<<(r-l*B)); } col[w][l]<==v; }
  for (var g=0;g<G;g++){ A[g]=Sel(W0+g,L); Bc[g]=Sel(W0+g,L);
    for (var i=0;i<W0+g;i++){ A[g].s[i]<==sa[g][i]; Bc[g].s[i]<==sb[g][i]; for (var l=0;l<L;l++){A[g].c[i][l]<==col[i][l]; Bc[g].c[i][l]<==col[i][l];} }
    for (var i=W0+g;i<W0+G;i++){ sa[g][i]===0; sb[g][i]===0; }
    for (var r=0;r<R;r++){ a[g][r]*(a[g][r]-1)===0; b[g][r]*(b[g][r]-1)===0; o[g][r]<==1-a[g][r]*b[g][r]; }
    for (var l=0;l<L;l++){ var pa=0; var pb=0; var po=0; for (var r=l*B;r<R&&r<(l+1)*B;r++){ var k=1<<(r-l*B); pa+=k*a[g][r]; pb+=k*b[g][r]; po+=k*o[g][r]; }
      pa===A[g].o[l]; pb===Bc[g].o[l]; col[W0+g][l]<==po; } }
  for (var l=0;l<L;l++) col[W0+G-1][l]===table[l]; }
