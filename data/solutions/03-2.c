// 03-2 用天平找小球 —— 参考解（翁恺 MOOC / PTA 题集，文章原码整理）
# include <stdio.h>

int main()
{
     int A, B, C;
     scanf("%d%d%d",&A, &B, &C);
     if(A != B && B ==C)
           printf("A");
     else if(B != A && A == C)
           printf("B");
     else if(C != A && A == B)
           printf("C");
    return 0;
}
