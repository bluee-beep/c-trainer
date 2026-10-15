// 05-3 求a的连续和 —— 参考解（翁恺 MOOC / PTA 题集，文章原码整理）
#include <stdio.h>
#include <math.h>

int main()
{
	int a, n, i, s = 0;
	scanf("%d%d", &a, &n);
	for(i=1; i<=n; ++i)
	{
		s += (pow(10.0,i)-1) * a / 9;
	}
	printf("%d", s);

	return 0;
}
