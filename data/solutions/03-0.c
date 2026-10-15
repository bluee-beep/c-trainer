// 03-0 超速判断 —— 参考解（翁恺 MOOC / PTA 题集，文章原码整理）
#include <stdio.h>

int main()
{
  int i;
  scanf("%d", &i);
  if(i <= 60)
    printf("Speed: %d - OK", i);
  else
    printf("Speed: %d - Speeding", i);
  return 0;
}
