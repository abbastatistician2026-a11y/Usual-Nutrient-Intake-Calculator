suppressMessages({library(lme4);library(glmmTMB)})
d <- read.csv("combined.csv", check.names=FALSE); names(d)[1] <- "Participant ID"
Recall <- d[d$Recall==1,]
lognormal_usual <- function(data, recall_data, nutrient, r = 2) {
  x <- data[[nutrient]]; mean_pos <- mean(x[x > 0], na.rm = TRUE); x[x == 0] <- mean_pos / 10000
  data2 <- data; data2$log_val <- log(x)
  model <- lmer(log_val ~ 1 + (1 | `Participant ID`), data = data2, REML = TRUE)
  VC <- as.data.frame(VarCorr(model)); var_b <- VC$vcov[1]; var_w <- sigma(model)^2; alpha <- fixef(model)[1]
  y <- recall_data[[nutrient]]; y[y == 0] <- mean_pos / 10000
  shrinkage <- if (is.na(var_b) || var_b <= 1e-7) 0 else sqrt(var_b / (var_b + var_w / r))
  exp(alpha + shrinkage * (log(y) - alpha))
}
gamma_tmb <- function(data, recall_data, nutrient, r = 2) {
  x <- data[[nutrient]]; mean_pos <- mean(x[x > 0], na.rm = TRUE); x[x == 0] <- mean_pos / 10000
  data2 <- data; data2$resp <- x
  m <- glmmTMB(resp ~ 1 + (1|`Participant ID`), data2, family=Gamma(link="log"))
  var_b <- VarCorr(m)$cond[[1]][1]; phi <- sigma(m)^2; alpha <- fixef(m)$cond[1]
  y <- recall_data[[nutrient]]; y[y == 0] <- mean_pos / 10000
  var_w <- trigamma(1/phi); s <- sqrt(var_b/(var_b+var_w/r)); exp(alpha + s*(log(y)-alpha))
}
out <- data.frame(pid=Recall[["Participant ID"]])
out$Energy_ln <- lognormal_usual(d, Recall, "Energy.Kcal")
out$VB12_ln <- lognormal_usual(d, Recall, "VB12")
out$Energy_g <- gamma_tmb(d, Recall, "Energy.Kcal")
out$Iron_g <- gamma_tmb(d, Recall, "IronFe.FE mg")
write.csv(out, "r_out.csv", row.names=FALSE)
print(head(out))
