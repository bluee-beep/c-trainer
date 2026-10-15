// 03-1 三天打鱼两天晒网 —— 参考解（翁恺 MOOC / PTA 题集，文章原码整理）
#include <stdio.h>

int main()
{
    int i;
    scanf("%d", &i);
    if (i % 5 <= 3 && i % 5 != 0)
        printf("Fishing in day %d", i);
    else
        printf("Drying in day %d", i);
    return 0;
}
