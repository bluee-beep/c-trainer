// 04-2 打印九九口诀表 —— 参考解（翁恺 MOOC / PTA 题集，文章原码整理）
#include <stdio.h>

int main(void)
{
    int n;
    scanf("%d", &n);
    int i, j;
    for (i=1; i<=n; i++)
    {
        for (j=1; j<=i; j++)
            printf("%d*%d=%-4d", j, i, i*j);
        puts("");
    }

    return 0;
}
