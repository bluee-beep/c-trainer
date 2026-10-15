// 05-0 求序列前N项和 —— 参考解（翁恺 MOOC / PTA 题集，文章原码整理）
#include <stdio.h>

int main()
{
	int n = 1, i;
	double a = 2, b = 1, t, s = 0;
	scanf("%d", &n);
	for(i=1; i<=n; ++i)
	{
		t = a;
		s += a/b;
		a += b;
		b = t;
	}
	printf("%.2lf", s);

	return 0;
}
