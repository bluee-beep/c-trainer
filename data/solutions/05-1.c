// 05-1 约分最简分式 —— 参考解（翁恺 MOOC / PTA 题集，文章原码整理）
#include <stdio.h>

int main()
{
	int i, j, n, k;
	scanf("%d/%d", &i, &j);
	loop:
		if(i >= j)
			n = j;
		else
			n = i;
		for(k=2; k<=n; ++k)
		{
			if(j % k == 0 && i % k == 0)
			{
				j /= k;
				i /= k;
			    goto loop;
			}
		}
	printf("%d/%d", i, j);

	return 0;
}
