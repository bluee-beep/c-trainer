// 04-0 求符合给定条件的整数集 —— 参考解（翁恺 MOOC / PTA 题集，文章原码整理）
#include <stdio.h>

int main()
{
	int A, i, j, k, p = 0;
	scanf("%d", &A);
	for(i=A; i<A+4; ++i)
		for(j=A; j<A+4; ++j)
			for(k=A; k<A+4; ++k)
			{
				if(i != j && i != k && j != k)
				{

					printf("%d", i*100+10*j+k);
					p++;
					if(p%6 == 0)
						printf("\n");
					else
						printf(" ");
				}
			}

	return 0;
}
